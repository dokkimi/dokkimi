jest.mock('@dokkimi/definition-resolver', () => ({
  resolveDefinitions: jest.fn(),
}));
jest.mock('@dokkimi/config', () => ({
  loadConfig: jest.fn(),
  buildServiceUrl: jest.fn(),
}));
jest.mock('../lib/cli-utils', () => ({
  fetchJson: jest.fn(),
}));
jest.mock('../lib/inspect-run', () => ({
  inspectRun: jest.fn(),
}));
jest.mock('../lib/menu', () => ({
  selectMenu: jest.fn(),
}));
jest.mock('../lib/terminal', () => ({
  enterAltScreen: jest.fn(),
  exitAltScreen: jest.fn(),
}));
jest.mock('../lib/project-path', () => ({
  getProjectPath: () => '/mock/project',
  latestRunUrl: (ctUrl: string, projectPath?: string) =>
    projectPath
      ? `${ctUrl}/runs/latest?projectPath=${encodeURIComponent(projectPath)}`
      : `${ctUrl}/runs/latest`,
}));

import { inspect } from './inspect';
import { resolveDefinitions } from '@dokkimi/definition-resolver';
import { fetchJson } from '../lib/cli-utils';
import { loadConfig, buildServiceUrl } from '@dokkimi/config';
import { inspectRun } from '../lib/inspect-run';
import { selectMenu } from '../lib/menu';
import { exitAltScreen } from '../lib/terminal';

const mockResolveDefinitions = resolveDefinitions as jest.Mock;
const mockFetchJson = fetchJson as jest.Mock;
const mockLoadConfig = loadConfig as jest.Mock;
const mockBuildServiceUrl = buildServiceUrl as jest.Mock;
const mockInspectRun = inspectRun as jest.Mock;
const mockSelectMenu = selectMenu as jest.Mock;

const mockExit = jest.spyOn(process, 'exit').mockImplementation(() => {
  throw new Error('process.exit');
});

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadConfig.mockReturnValue({
    services: { controlTower: { host: 'localhost', port: 19001 } },
    storage: { dir: '/tmp/storage' },
  });
  mockBuildServiceUrl.mockReturnValue('http://localhost:19001');
  mockInspectRun.mockResolvedValue(undefined);
});

describe('inspect', () => {
  it('shows help and exits on --help flag', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await expect(inspect(['--help'])).rejects.toThrow('process.exit');
    expect(mockExit).toHaveBeenCalledWith(0);
    expect(logSpy.mock.calls[0][0]).toContain('Usage: dokkimi inspect');
    logSpy.mockRestore();
  });

  it('shows help and exits on -h flag', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await expect(inspect(['-h'])).rejects.toThrow('process.exit');
    expect(mockExit).toHaveBeenCalledWith(0);
    logSpy.mockRestore();
  });

  it('fetches latest run and calls inspectRun', async () => {
    const instances = [
      { id: 'inst-1', name: 'test-a', status: 'PASSED' },
      { id: 'inst-2', name: 'test-b', status: 'FAILED' },
    ];
    mockFetchJson.mockResolvedValue({ runId: 'run-1', instances });

    await inspect([]);

    expect(mockFetchJson).toHaveBeenCalledWith(
      'http://localhost:19001/runs/latest?projectPath=%2Fmock%2Fproject',
    );
    expect(mockInspectRun).toHaveBeenCalledWith(
      'http://localhost:19001',
      'run-1',
      instances,
      '/tmp/storage',
    );
  });

  it('handles no latest run', async () => {
    mockFetchJson.mockResolvedValue(null);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();

    await inspect([]);

    expect(logSpy).toHaveBeenCalledWith(
      'No run history found. Run `dokkimi run` first.',
    );
    expect(mockInspectRun).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it('passes target filter to inspectRun', async () => {
    const instances = [
      { id: 'inst-1', name: 'auth', status: 'PASSED' },
      { id: 'inst-2', name: 'billing', status: 'PASSED' },
    ];
    mockFetchJson.mockResolvedValue({ runId: 'run-2', instances });
    mockResolveDefinitions.mockReturnValue({
      definitions: [{ name: 'auth' }],
      errors: [],
    });

    await inspect(['auth']);

    expect(mockResolveDefinitions).toHaveBeenCalledWith('auth');
    expect(mockInspectRun).toHaveBeenCalledWith(
      'http://localhost:19001',
      'run-2',
      [{ id: 'inst-1', name: 'auth', status: 'PASSED' }],
      '/tmp/storage',
    );
  });

  it('shows message when target filter matches no instances', async () => {
    const instances = [{ id: 'inst-1', name: 'auth', status: 'PASSED' }];
    mockFetchJson.mockResolvedValue({ runId: 'run-3', instances });
    mockResolveDefinitions.mockReturnValue({
      definitions: [{ name: 'nonexistent' }],
      errors: [],
    });
    const logSpy = jest.spyOn(console, 'log').mockImplementation();

    await inspect(['nonexistent']);

    expect(logSpy).toHaveBeenCalledWith(
      'No matching instances found for "nonexistent".',
    );
    expect(mockInspectRun).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });
});

describe('inspect --run', () => {
  let writeSpy: jest.SpyInstance;
  const runs = [
    {
      runId: 'run-2',
      projectPath: '/shop',
      status: 'FAILED',
      createdAt: '2026-01-02T00:00:00Z',
      completedAt: '2026-01-02T00:01:00Z',
      instances: [
        { id: 'i-4', name: 'checkout', status: 'STOPPED' },
        { id: 'i-5', name: 'login', status: 'FAILED' },
      ],
    },
    {
      runId: 'run-1',
      projectPath: '/shop',
      status: 'COMPLETED',
      createdAt: '2026-01-01T00:00:00Z',
      completedAt: '2026-01-01T00:01:00Z',
      instances: [{ id: 'i-1', name: 'login', status: 'STOPPED' }],
    },
  ];

  /** The next run picker picks this run, or exits on null */
  function pickRun(runId: string | null) {
    mockSelectMenu.mockImplementationOnce(
      async (items: { value: { runId: string } | null }[]) => {
        const index = items.findIndex((i) => i.value?.runId === runId);
        return index === -1 ? null : { value: items[index].value, index };
      },
    );
  }

  beforeEach(() => {
    mockFetchJson.mockImplementation(async (url: string) =>
      url.includes('/runs/history') ? runs : null,
    );
    mockResolveDefinitions.mockReturnValue({
      definitions: [{ name: 'login' }],
      errors: [],
    });
    writeSpy = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
  });

  afterEach(() => {
    writeSpy.mockRestore();
  });

  it('says so when there is no run history', async () => {
    mockFetchJson.mockResolvedValue(null);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();

    await inspect(['--run']);

    expect(logSpy).toHaveBeenCalledWith(
      'No run history found. Run `dokkimi run` first.',
    );
    expect(mockSelectMenu).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it("inspects each picked run's definitions for the target, until the picker is left", async () => {
    pickRun('run-2');
    pickRun('run-1');
    pickRun(null);

    await inspect(['--run', 'login']);

    expect(
      mockInspectRun.mock.calls.map(([, runId, inst]) => [runId, inst]),
    ).toEqual([
      ['run-2', [runs[0].instances[1]]],
      ['run-1', [runs[1].instances[0]]],
    ]);
    expect(exitAltScreen).toHaveBeenCalledTimes(1);
  });

  it("skips a picked run with none of the target's definitions", async () => {
    mockResolveDefinitions.mockReturnValue({
      definitions: [{ name: 'checkout' }],
      errors: [],
    });
    pickRun('run-1');
    pickRun(null);

    await inspect(['--run', 'checkout']);

    expect(mockInspectRun).not.toHaveBeenCalled();
    expect(mockSelectMenu).toHaveBeenCalledTimes(2);
  });

  it('leaves the alternate screen when inspecting fails', async () => {
    mockInspectRun.mockRejectedValue(new Error('Control Tower went away'));
    pickRun('run-1');

    await expect(inspect(['--run'])).rejects.toThrow('Control Tower went away');

    expect(exitAltScreen).toHaveBeenCalled();
  });
});
