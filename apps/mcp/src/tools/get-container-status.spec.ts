jest.mock('../lib/ct-client');
jest.mock('../lib/dokkimi-dir', () => ({
  findDokkimiDir: () => '/project/.dokkimi',
}));

import { ctFetch, ctFetchOrNull } from '../lib/ct-client';
import { registerGetContainerStatus } from './get-container-status';
import { createMockServer, parseContent } from './__helpers__/mock-server';

const mockCtFetch = ctFetch as jest.Mock;
const mockCtFetchOrNull = ctFetchOrNull as jest.Mock;

function containerStatus(params: Record<string, unknown> = {}) {
  const { server, call } = createMockServer();
  registerGetContainerStatus(server);
  return call('get_container_status', params);
}

beforeEach(() => {
  mockCtFetch.mockReset();
  mockCtFetchOrNull.mockReset();
  mockCtFetch.mockImplementation(async (url: string) => {
    if (url !== '/namespaces/instances/i2') {
      throw new Error(`Control Tower returned 404: ${url}`);
    }
    return {
      id: 'i2',
      items: [
        {
          itemDefinitionName: 'api',
          status: 'RUNNING',
          readinessStatus: 'READY',
        },
        {
          itemDefinitionName: 'postgres-db',
          status: 'CRASHED',
          readinessStatus: null,
        },
      ],
    };
  });
});

describe('get_container_status', () => {
  it('returns each container of the given instance', async () => {
    const result = await containerStatus({ instanceId: 'i2' });

    expect(result.isError).toBeUndefined();
    expect(parseContent(result)).toEqual({
      instanceId: 'i2',
      containers: [
        { name: 'api', status: 'RUNNING', readiness: 'READY' },
        { name: 'postgres-db', status: 'CRASHED', readiness: 'UNKNOWN' },
      ],
    });
  });

  it('uses the first instance of the latest run when none is given', async () => {
    mockCtFetchOrNull.mockResolvedValue({
      runId: 'run-1',
      status: 'RUNNING',
      instances: [
        { id: 'i2', name: 'orders', status: 'RUNNING' },
        { id: 'i3', name: 'refunds', status: 'RUNNING' },
      ],
    });

    const data = parseContent(await containerStatus());

    expect(data.instanceId).toBe('i2');
    expect(data.containers).toHaveLength(2);
  });

  it.each([
    ['there is no run', null],
    [
      'the run has no instances',
      { runId: 'run-1', status: 'COMPLETED', instances: [] },
    ],
  ])('is an error when %s', async (_, run) => {
    mockCtFetchOrNull.mockResolvedValue(run);

    const result = await containerStatus();

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/No run found/);
  });

  it('is an error when Control Tower does not know the instance', async () => {
    const result = await containerStatus({ instanceId: 'nope' });

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/404/);
  });
});
