jest.mock('@dokkimi/config', () => ({
  ...jest.requireActual('@dokkimi/config'),
  loadConfig: jest.fn(() => ({
    services: { controlTower: { host: 'localhost', port: 19001 } },
  })),
  buildServiceUrl: jest.fn(() => 'http://ct'),
}));
jest.mock('@dokkimi/telemetry', () => ({
  trackEvent: jest.fn(),
}));
jest.mock('../lib/cli-utils', () => ({
  ...jest.requireActual('../lib/cli-utils'),
  fetchJson: jest.fn(),
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { junit } from './junit';
import { fetchJson } from '../lib/cli-utils';

const mockFetchJson = fetchJson as jest.Mock;

const latestRun = {
  runId: 'run-7',
  status: 'COMPLETED',
  createdAt: '2026-01-01T00:00:00Z',
  completedAt: '2026-01-01T00:01:30Z',
  instances: [
    { id: 'i-1', name: 'orders', status: 'STOPPED', testStatus: 'PASSED' },
    { id: 'i-2', name: 'users', status: 'STOPPED', testStatus: 'FAILED' },
    { id: 'i-3', name: 'search', status: 'STOPPED', testStatus: null },
  ],
};

let tmpDir: string;
let exitSpy: jest.SpyInstance;
let stdout: string;

beforeEach(() => {
  jest.clearAllMocks();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'junit-cmd-'));
  mockFetchJson.mockImplementation(async (url: string) =>
    url.startsWith('http://ct/runs/latest') ? latestRun : null,
  );
  stdout = '';
  jest.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('junit', () => {
  it("writes the latest run's report to stdout, with what didn't pass as failures and errors", async () => {
    await junit([]);

    expect(stdout).toContain(
      '<testsuite name="run-7" tests="3" failures="1" errors="1" skipped="0" time="90.000"',
    );
    expect(stdout).toContain('<error message="Never ran">');
  });

  it('writes to the file given with -o', async () => {
    const out = path.join(tmpDir, 'reports', 'dokkimi.xml');

    await junit(['-o', out]);

    expect(fs.readFileSync(out, 'utf-8')).toContain('<testcase name="orders"');
    expect(stdout).toBe('');
    expect(console.error).toHaveBeenCalledWith(`JUnit XML written to ${out}`);
  });

  it('with --failed, reports every definition that did not pass', async () => {
    await junit(['--failed']);

    expect(stdout).toContain('tests="2"');
    expect(stdout).not.toContain('name="orders"');
    expect(stdout).toContain('name="search"');
  });

  it('with --failed, says so and exits 0 when everything passed', async () => {
    mockFetchJson.mockResolvedValue({
      ...latestRun,
      instances: [latestRun.instances[0]],
    });

    await expect(junit(['--failed'])).rejects.toThrow('process.exit');

    expect(console.error).toHaveBeenCalledWith(
      'No failed instances in the selected run.',
    );
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('reports the run named with --run', async () => {
    mockFetchJson.mockImplementation(async (url: string) =>
      url === 'http://ct/runs/run-3/status'
        ? { ...latestRun, runId: 'run-3' }
        : null,
    );

    await junit(['--run', 'run-3']);

    expect(stdout).toContain('<testsuite name="run-3"');
  });

  it('exits 1 when the run named with --run does not exist', async () => {
    await expect(junit(['--run', 'run-404'])).rejects.toThrow('process.exit');

    expect(console.error).toHaveBeenCalledWith('Run run-404 not found.');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('exits 1 when there is no run yet', async () => {
    mockFetchJson.mockResolvedValue(null);

    await expect(junit([])).rejects.toThrow('process.exit');

    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('No run history found'),
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it.each([['-o'], ['--dir']])('exits 1 when %s has no value', async (flag) => {
    await expect(junit([flag, '--summary'])).rejects.toThrow('process.exit');

    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(mockFetchJson).not.toHaveBeenCalled();
  });

  it('with --summary, writes a markdown summary of the run', async () => {
    await junit(['--summary']);

    expect(stdout).toContain('| 3 | 1 | 1 | 1 | 0 | 90s |');
    expect(stdout).toContain(':x: run-7 / users');
  });

  it('with --summary --dir, summarizes the XML reports in the folder without Control Tower', async () => {
    fs.writeFileSync(
      path.join(tmpDir, 'shard-1.xml'),
      `<?xml version="1.0" encoding="UTF-8"?>
<testsuites tests="1" failures="0" errors="0" skipped="0" time="4.000">
  <testsuite name="run-1" tests="1" failures="0" errors="0" skipped="0" time="4.000">
    <testcase name="orders" classname="orders"></testcase>
  </testsuite>
</testsuites>`,
    );

    await junit(['--summary', '--dir', tmpDir]);

    expect(stdout).toContain('| :white_check_mark: | orders | - |');
    expect(mockFetchJson).not.toHaveBeenCalled();
  });

  it('with --summary --dir, exits 1 when the folder has no XML reports', async () => {
    await expect(junit(['--summary', '--dir', tmpDir])).rejects.toThrow(
      'process.exit',
    );

    expect(console.error).toHaveBeenCalledWith(
      'No XML files found in the specified directory.',
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
