jest.mock('@dokkimi/definition-resolver', () => ({
  resolveDefinitions: jest.fn(),
}));
jest.mock('@dokkimi/service-manager', () => ({
  ensureServicesRunning: jest.fn(),
  resolveAppRoot: jest.fn(() => '/app-root'),
}));
jest.mock('../lib/cli-utils', () => ({
  ...jest.requireActual('../lib/cli-utils'),
  fetchJson: jest.fn(),
  fetchPostWithError: jest.fn(),
}));
jest.mock('../lib/registry-credentials', () => ({
  resolveRegistryCredentials: jest.fn(),
}));

import { executeRun, readFailedNames } from './run-executor';
import { resolveDefinitions } from '@dokkimi/definition-resolver';
import { fetchJson, fetchPostWithError } from '../lib/cli-utils';
import { resolveRegistryCredentials } from '../lib/registry-credentials';
import type { DokkimiConfig } from '@dokkimi/config';

const mockResolveDefinitions = resolveDefinitions as jest.Mock;
const mockFetchJson = fetchJson as jest.Mock;
const mockFetchPost = fetchPostWithError as jest.Mock;
const mockRegistryCredentials = resolveRegistryCredentials as jest.Mock;

const config = {} as DokkimiConfig;

function definition(name: string) {
  return {
    name,
    sourceFile: `/project/.dokkimi/${name}.yml`,
    definition: { name, items: [], tests: [] },
    initFiles: [],
    mountFiles: [],
  };
}

/** The URLs and bodies the CLI posted to Control Tower */
function posts(): [string, unknown][] {
  return mockFetchPost.mock.calls.map(([url, body]) => [url, body]);
}

/** Run in CI mode; Control Tower reports every submitted definition passed */
function execute(target?: string, filterNames?: string[]) {
  return executeRun(
    'http://ct',
    config,
    target,
    new AbortController(),
    filterNames,
    true,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockResolveDefinitions.mockReturnValue({
    definitions: [definition('orders'), definition('users')],
    errors: [],
    config: {},
    consumedFiles: [],
    dokkimiDir: '/project/.dokkimi',
  });
  mockRegistryCredentials.mockReturnValue([]);
  mockFetchPost.mockImplementation(async (url: string, body: any) =>
    url === 'http://ct/runs'
      ? {
          data: {
            runId: 'run-1',
            instances: body.definitions.map((name: string) => ({
              id: `i-${name}`,
              name,
              status: 'PENDING',
            })),
          },
        }
      : { data: {} },
  );
  mockFetchJson.mockImplementation(async (url: string) => {
    if (url === 'http://ct/runs/run-1/status') {
      const created = mockFetchPost.mock.calls.find(
        ([u]) => u === 'http://ct/runs',
      )![1] as { definitions: string[] };
      return {
        runId: 'run-1',
        status: 'COMPLETED',
        instances: created.definitions.map((name) => ({
          id: `i-${name}`,
          name,
          status: 'STOPPED',
          testStatus: 'PASSED',
        })),
      };
    }
    return null;
  });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('executeRun', () => {
  it("creates the run for the project, submits each definition, and returns Control Tower's result", async () => {
    const result = await execute();

    expect(posts().map(([url]) => url)).toEqual([
      'http://ct/runs',
      'http://ct/runs/run-1/instances/i-orders',
      'http://ct/runs/run-1/instances/i-users',
    ]);
    expect(posts()[0][1]).toEqual({
      definitions: ['orders', 'users'],
      projectPath: '/project',
    });
    expect(result).toMatchObject({ passed: true, runId: 'run-1' });
  });

  it('fails without a run when Control Tower refuses to create it', async () => {
    mockFetchPost.mockResolvedValue({ error: 'Docker is not running' });

    const result = await execute();

    expect(result).toEqual({
      passed: false,
      runId: null,
      runStatus: '',
      instances: [],
    });
    expect(posts()).toHaveLength(1);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to create run: Docker is not running'),
    );
  });

  it('names a definition Control Tower rejects, and still submits the rest', async () => {
    const accept = mockFetchPost.getMockImplementation()!;
    mockFetchPost.mockImplementation(async (url: string, body: unknown) =>
      url.endsWith('/i-orders')
        ? { error: 'items[0] has no image' }
        : accept(url, body),
    );

    await execute();

    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining(
        'Failed to submit "orders": items[0] has no image',
      ),
    );
    expect(posts().map(([url]) => url)).toContain(
      'http://ct/runs/run-1/instances/i-users',
    );
  });

  it('fails before creating a run when registry credentials cannot be read', async () => {
    mockRegistryCredentials.mockImplementation(() => {
      throw new Error('registries.yaml: ghcr.io has no password');
    });

    const result = await execute();

    expect(result.passed).toBe(false);
    expect(posts()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('registries.yaml: ghcr.io has no password'),
    );
  });

  it('sends registry credentials with the run', async () => {
    const creds = [
      { registryUrl: 'ghcr.io', username: 'ci-bot', password: 'token-1' },
    ];
    mockRegistryCredentials.mockReturnValue(creds);

    await execute();

    expect(posts()[0][1]).toMatchObject({ registryCredentials: creds });
  });

  it('runs only the named definitions when re-running', async () => {
    await execute(undefined, ['users']);

    expect(posts()[0][1]).toMatchObject({ definitions: ['users'] });
    expect(posts().map(([url]) => url)).not.toContain(
      'http://ct/runs/run-1/instances/i-orders',
    );
  });

  it('fails without a run when a re-run names nothing that still exists', async () => {
    const result = await execute(undefined, ['deleted-test']);

    expect(result).toMatchObject({ passed: false, runId: null });
    expect(posts()).toEqual([]);
  });

  it('warns when config.yaml targets a newer Dokkimi', async () => {
    mockResolveDefinitions.mockReturnValue({
      ...mockResolveDefinitions(),
      config: { dokkimi: '999.0.0' },
    });

    await execute();

    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('config.yaml targets Dokkimi 999.0.0'),
    );
  });
});

describe('readFailedNames', () => {
  it("names every definition of the target's last run that didn't pass", async () => {
    mockFetchJson.mockResolvedValue({
      status: 'COMPLETED',
      instances: [
        { name: 'orders', status: 'STOPPED', testStatus: 'PASSED' },
        { name: 'users', status: 'STOPPED', testStatus: 'FAILED' },
        { name: 'search', status: 'STOPPED', testStatus: null },
      ],
    });

    expect(await readFailedNames('http://ct', 'orders')).toEqual([
      'users',
      'search',
    ]);
    expect(mockResolveDefinitions).toHaveBeenCalledWith('orders');
    expect(mockFetchJson).toHaveBeenCalledWith(
      'http://ct/runs/latest?projectPath=%2Fproject',
    );
  });

  it('is empty when the project has no run', async () => {
    mockFetchJson.mockResolvedValue(null);

    expect(await readFailedNames('http://ct')).toEqual([]);
  });

  it('is empty when the target cannot be resolved', async () => {
    mockResolveDefinitions.mockImplementation(() => {
      throw new Error('No .dokkimi directory found');
    });

    expect(await readFailedNames('http://ct', 'nowhere')).toEqual([]);
  });
});
