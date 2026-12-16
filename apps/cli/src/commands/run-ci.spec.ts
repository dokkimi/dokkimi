// `dokkimi run --ci` end to end through the CLI: only Control Tower's HTTP
// answers, the definition files and Docker are faked. The poll loop, the
// outcome rules and the exit code are the real ones.
jest.mock('@dokkimi/definition-resolver', () => ({
  resolveDefinitions: jest.fn(),
}));
jest.mock('@dokkimi/service-manager', () => ({
  ensureServicesRunning: jest.fn(),
  resolveAppRoot: jest.fn(() => '/app-root'),
}));
jest.mock('@dokkimi/telemetry', () => ({
  trackEvent: jest.fn(),
}));
jest.mock('@dokkimi/config', () => ({
  ...jest.requireActual('@dokkimi/config'),
  loadConfig: jest.fn(() => ({
    services: { controlTower: { host: 'localhost', port: 19001 } },
  })),
  buildServiceUrl: jest.fn(() => 'http://ct'),
}));
jest.mock('../lib/cli-utils', () => ({
  ...jest.requireActual('../lib/cli-utils'),
  fetchJson: jest.fn(),
  fetchPostWithError: jest.fn(),
  stopRun: jest.fn(),
  sleep: jest.fn(),
}));
jest.mock('../lib/registry-credentials', () => ({
  resolveRegistryCredentials: jest.fn(() => []),
}));
jest.mock('../lib/update-check', () => ({
  checkForUpdate: jest.fn(),
}));

import { run } from './run';
import { resolveDefinitions } from '@dokkimi/definition-resolver';
import {
  fetchJson,
  fetchPostWithError,
  sleep,
  stopRun,
} from '../lib/cli-utils';

const mockResolveDefinitions = resolveDefinitions as jest.Mock;
const mockFetchJson = fetchJson as jest.Mock;
const mockFetchPost = fetchPostWithError as jest.Mock;
const mockSleep = sleep as jest.Mock;

function definition(name: string) {
  return {
    name,
    sourceFile: `/project/.dokkimi/${name}.yml`,
    definition: { name, items: [], tests: [] },
    initFiles: [],
    mountFiles: [],
  };
}

/** Control Tower answers every status poll with this run */
function ctReports(status: string, instances: object[]) {
  mockFetchJson.mockImplementation(async (url: string) => {
    if (url === 'http://ct/runs/run-1/status') {
      return { runId: 'run-1', status, instances };
    }
    if (url.includes('/logs/test-execution/')) {
      return { logs: [] };
    }
    return [];
  });
}

let exitSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  // Each poll's wait moves the clock on instead of sleeping
  mockSleep.mockImplementation(async (ms: number) => {
    jest.advanceTimersByTime(ms);
  });
  mockResolveDefinitions.mockReturnValue({
    definitions: [definition('orders'), definition('users')],
    errors: [],
    config: {},
    consumedFiles: [],
  });
  mockFetchPost.mockImplementation(async (url: string) =>
    url === 'http://ct/runs'
      ? {
          data: {
            runId: 'run-1',
            instances: [
              { id: 'i-orders', name: 'orders', status: 'PENDING' },
              { id: 'i-users', name: 'users', status: 'PENDING' },
            ],
          },
        }
      : { data: {} },
  );
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  process.removeAllListeners('SIGINT');
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGHUP');
});

const passedOrders = {
  id: 'i-orders',
  name: 'orders',
  status: 'STOPPED',
  testStatus: 'PASSED',
};
const passedUsers = { ...passedOrders, id: 'i-users', name: 'users' };

describe('dokkimi run --ci exit code', () => {
  it('is 0 when every definition passed', async () => {
    ctReports('COMPLETED', [passedOrders, passedUsers]);

    await expect(run(['--ci'])).rejects.toThrow('process.exit');

    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it('is 1 when one definition failed', async () => {
    ctReports('COMPLETED', [
      passedOrders,
      { ...passedUsers, testStatus: 'FAILED' },
    ]);

    await expect(run(['--ci'])).rejects.toThrow('process.exit');

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('is 1 when one definition is invalid, though the rest passed', async () => {
    mockResolveDefinitions.mockReturnValue({
      definitions: [definition('orders'), definition('users')],
      errors: [
        {
          file: '/project/.dokkimi/broken.yml',
          errors: ['items[0].image is required'],
          warnings: [],
        },
      ],
      config: {},
      consumedFiles: [],
    });
    ctReports('COMPLETED', [passedOrders, passedUsers]);

    await expect(run(['--ci'])).rejects.toThrow('process.exit');

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('is 1 when Control Tower finishes the run with no definitions in it', async () => {
    ctReports('COMPLETED', []);

    await expect(run(['--ci'])).rejects.toThrow('process.exit');

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('is 1 when the run is still going at the timeout', async () => {
    ctReports('RUNNING', [
      passedOrders,
      { ...passedUsers, status: 'RUNNING', testStatus: null },
    ]);

    await expect(run(['--ci', '--timeout', '10'])).rejects.toThrow(
      'process.exit',
    );

    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('Timed out after'),
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});

// Before, only SIGINT was handled: the MCP's run_tests timeout (SIGTERM) or a
// closed terminal (SIGHUP) killed the CLI and left the run holding Control Tower
describe.each(['SIGTERM', 'SIGHUP'])('dokkimi run --ci on %s', (signal) => {
  it('stops its run and exits 1 without waiting for the timeout', async () => {
    ctReports('RUNNING', [
      { ...passedOrders, status: 'RUNNING', testStatus: null },
      { ...passedUsers, status: 'RUNNING', testStatus: null },
    ]);
    // The signal arrives during the first poll wait. The test calls the
    // handler itself so it can await it
    let handling: Promise<void> | undefined;
    mockSleep.mockImplementationOnce(async () => {
      const [handler] = process.listeners(signal as NodeJS.Signals);
      handling = (handler as () => Promise<void>)();
    });

    await expect(run(['--ci'])).rejects.toThrow('process.exit');
    await expect(handling).rejects.toThrow('process.exit');

    expect(stopRun).toHaveBeenCalledWith('http://ct', 'run-1');
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(mockSleep).toHaveBeenCalledTimes(1);
    expect(console.log).not.toHaveBeenCalledWith(
      expect.stringContaining('Timed out after'),
    );
  });
});
