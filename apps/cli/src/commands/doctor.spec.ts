jest.mock('@dokkimi/platform');
jest.mock('@dokkimi/telemetry');
jest.mock('@dokkimi/service-manager');
jest.mock('@dokkimi/config', () => ({
  loadConfig: jest.fn().mockReturnValue({
    services: { controlTower: { host: 'localhost', port: 19001 } },
  }),
}));
jest.mock('../lib/cli-utils', () => {
  const actual = jest.requireActual('../lib/cli-utils');
  return { ...actual };
});
jest.mock('../lib/update-check', () => ({
  getUpdateStatus: jest.fn(),
}));
const MOCK_INSTALLED = [
  { path: '/home/.claude.json', dir: '/home/.claude' },
  { path: '/home/.cursor/mcp.json', dir: '/home/.cursor' },
  { path: '/home/.codex/config.toml', dir: '/home/.codex' },
];
let mockInstalled = MOCK_INSTALLED;
jest.mock('../lib/mcp-config', () => ({
  installedMcpConfigs: () => mockInstalled,
  getMcpConfigProblem: jest.fn(),
}));
jest.mock('fs');

import {
  execSilent,
  isCommandAvailable,
  getDiskSpaceAvailable,
} from '@dokkimi/platform';
import { trackEvent } from '@dokkimi/telemetry';
import { getServiceStatus } from '@dokkimi/service-manager';
import { existsSync, readFileSync, statSync } from 'fs';
import { getUpdateStatus } from '../lib/update-check';
import { getMcpConfigProblem } from '../lib/mcp-config';
import { doctor } from './doctor';

const mockExecSilent = execSilent as jest.Mock;
const mockIsCommand = isCommandAvailable as jest.Mock;
const mockDiskSpace = getDiskSpaceAvailable as jest.Mock;
const mockTrack = trackEvent as jest.Mock;
const mockServiceStatus = getServiceStatus as jest.Mock;
const mockExistsSync = existsSync as jest.Mock;
const mockReadFileSync = readFileSync as jest.Mock;
const mockStatSync = statSync as jest.Mock;
const mockMcpProblem = getMcpConfigProblem as jest.Mock;
const mockGetUpdateStatus = getUpdateStatus as jest.Mock;

let consoleSpy: jest.SpyInstance;
let exitSpy: jest.SpyInstance;

function setupAllPassing() {
  // Docker
  mockExecSilent.mockImplementation((cmd: string) => {
    if (cmd === 'docker info') {
      return 'ok';
    }
    if (cmd.includes('docker system info')) {
      return '8589934592';
    } // 8GB
    if (cmd.includes('docker version')) {
      return '27.0.3';
    }
    return '';
  });
  mockIsCommand.mockReturnValue(true);
  mockDiskSpace.mockReturnValue(100);
  mockServiceStatus.mockResolvedValue({ healthy: true });
  // Database: file exists with valid SQLite header and core tables
  mockExistsSync.mockReturnValue(true);
  mockStatSync.mockReturnValue({ size: 4096 });
  const header = Buffer.alloc(128 * 1024);
  header.write('SQLite format 3', 0, 'ascii');
  header.write('runs', 100, 'ascii');
  mockReadFileSync.mockReturnValue(header);
}

beforeEach(() => {
  consoleSpy = jest.spyOn(console, 'log').mockImplementation();
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  jest.clearAllMocks();
  // Re-apply console/exit spies after clearAllMocks
  consoleSpy = jest.spyOn(console, 'log').mockImplementation();
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  mockMcpProblem.mockReturnValue(null);
  mockGetUpdateStatus.mockResolvedValue({
    currentVersion: '1.0.0',
    updateAvailable: false,
  });
});

afterEach(() => {
  consoleSpy.mockRestore();
  exitSpy.mockRestore();
});

describe('doctor', () => {
  it('shows help and exits 0 with --help', async () => {
    await expect(doctor(['--help'])).rejects.toThrow('process.exit');
    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('Usage: dokkimi doctor'),
    );
  });

  it('all checks pass exits 0', async () => {
    setupAllPassing();

    await doctor([]);

    expect(exitSpy).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('All checks passed'),
    );
  });

  it('Docker not installed reports failure and exits 1', async () => {
    setupAllPassing();
    // Docker fails
    mockExecSilent.mockImplementation((cmd: string) => {
      if (cmd === 'docker info') {
        throw new Error('not found');
      }
      return '';
    });
    mockIsCommand.mockImplementation((cmd: string) => {
      if (cmd === 'docker') {
        return false;
      }
      return true;
    });

    await expect(doctor([])).rejects.toThrow('process.exit');

    expect(exitSpy).toHaveBeenCalledWith(1);
    // Should mention Docker not installed in console output
    const allLogs = consoleSpy.mock.calls
      .map((c: unknown[]) => c.join(' '))
      .join('\n');
    expect(allLogs).toContain('not installed');
  });

  it('low disk space reports failure and exits 1', async () => {
    setupAllPassing();
    mockDiskSpace.mockReturnValue(2);

    await expect(doctor([])).rejects.toThrow('process.exit');

    expect(exitSpy).toHaveBeenCalledWith(1);
    const allLogs = consoleSpy.mock.calls
      .map((c: unknown[]) => c.join(' '))
      .join('\n');
    expect(allLogs).toContain('2 GB available');
  });

  it('database with empty file reports failure', async () => {
    setupAllPassing();
    mockStatSync.mockReturnValue({ size: 0 });

    await expect(doctor([])).rejects.toThrow('process.exit');

    expect(exitSpy).toHaveBeenCalledWith(1);
    const allLogs = consoleSpy.mock.calls
      .map((c: unknown[]) => c.join(' '))
      .join('\n');
    expect(allLogs).toContain('empty');
  });

  it('database with valid schema passes', async () => {
    setupAllPassing();

    await doctor([]);

    expect(exitSpy).not.toHaveBeenCalled();
    const allLogs = consoleSpy.mock.calls
      .map((c: unknown[]) => c.join(' '))
      .join('\n');
    expect(allLogs).toContain('initialized');
  });

  it('a large logs.db (with its write-ahead log) is a warning, never a failure', async () => {
    setupAllPassing();
    mockStatSync.mockImplementation((p: string) => ({
      size:
        p.endsWith('logs.db') || p.endsWith('logs.db-wal')
          ? 600 * 1024 * 1024
          : 4096,
    }));

    await doctor(['--json']);

    expect(exitSpy).not.toHaveBeenCalled();
    const output = JSON.parse(consoleSpy.mock.calls[0][0] as string);
    const check = output.checks.find(
      (c: { name: string }) => c.name === 'Log Database',
    );
    expect(check).toMatchObject({ passed: false, warning: true });
    expect(check.detail).toContain('1200.0 MB');
  });

  it('tracks telemetry with per-check results', async () => {
    setupAllPassing();

    await doctor([]);

    expect(mockTrack).toHaveBeenCalledWith(
      'cli_doctor_result',
      expect.objectContaining({
        passed: true,
        failure_count: 0,
        checks: expect.any(Object),
      }),
    );
  });

  it('available update is a warning in --json, never a failure', async () => {
    setupAllPassing();
    mockGetUpdateStatus.mockResolvedValue({
      currentVersion: '1.0.0',
      updateAvailable: true,
      latestVersion: '2.0.0',
      updateCommand: 'npm install -g dokkimi',
      releaseNotesUrl: 'https://dokkimi.com/docs/release-notes',
    });

    await doctor(['--json']);

    expect(exitSpy).not.toHaveBeenCalled();
    const output = JSON.parse(consoleSpy.mock.calls[0][0] as string);
    expect(output.passed).toBe(true);
    expect(output.failed).toBeUndefined();
    const versionCheck = output.checks.find(
      (c: { name: string }) => c.name === 'CLI Version',
    );
    expect(versionCheck).toMatchObject({ passed: false, warning: true });
  });

  it('unusable MCP config is a warning, never a failure', async () => {
    setupAllPassing();
    mockMcpProblem.mockImplementation(({ path: p }: { path: string }) =>
      p.endsWith('.claude.json')
        ? `${p} is not valid JSON`
        : p.endsWith('.toml')
          ? `${p} is not valid TOML`
          : null,
    );

    await doctor(['--json']);

    expect(exitSpy).not.toHaveBeenCalled();
    const output = JSON.parse(consoleSpy.mock.calls[0][0] as string);
    expect(output.passed).toBe(true);
    const check = output.checks.find(
      (c: { name: string }) => c.name === 'MCP Config',
    );
    expect(check).toMatchObject({
      passed: false,
      warning: true,
      detail:
        '/home/.claude.json is not valid JSON; /home/.codex/config.toml is not valid TOML',
    });
    expect(mockMcpProblem.mock.calls.map((c) => c[0].path)).toEqual([
      '/home/.claude.json',
      '/home/.cursor/mcp.json',
      '/home/.codex/config.toml',
    ]);
  });

  it('passes the MCP check when no AI tool is installed', async () => {
    setupAllPassing();
    mockInstalled = [];
    try {
      await doctor(['--json']);
    } finally {
      mockInstalled = MOCK_INSTALLED;
    }

    const output = JSON.parse(consoleSpy.mock.calls[0][0] as string);
    const check = output.checks.find(
      (c: { name: string }) => c.name === 'MCP Config',
    );
    expect(check).toMatchObject({
      passed: true,
      detail: 'no supported AI tools found',
    });
  });

  it('missing .dokkimi/ is a warning, not a failure', async () => {
    setupAllPassing();
    // .dokkimi dir doesn't exist but DB does
    mockExistsSync.mockImplementation((p: string) => {
      if (p.endsWith('.dokkimi')) {
        return false;
      }
      if (p.endsWith('dokkimi.db')) {
        return true;
      }
      return true;
    });

    await doctor([]);

    // Should not fail (exit 1) just for missing .dokkimi/
    expect(exitSpy).not.toHaveBeenCalled();
    expect(mockTrack).toHaveBeenCalledWith(
      'cli_doctor_result',
      expect.objectContaining({
        passed: true,
        warning_count: 1,
      }),
    );
  });
});
