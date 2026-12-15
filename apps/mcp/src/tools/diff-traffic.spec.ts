jest.mock('../lib/ct-client');
jest.mock('../lib/dokkimi-dir', () => ({
  findDokkimiDir: () => '/project/.dokkimi',
}));

import { ctFetch } from '../lib/ct-client';
import { registerDiffTraffic } from './diff-traffic';
import { createMockServer, parseContent } from './__helpers__/mock-server';

const mockCtFetch = ctFetch as jest.Mock;

const log = (method: string, url: string, statusCode: number | null) => ({
  method,
  url,
  statusCode,
  origin: 'test-agent',
  target: 'api',
});

/** Two runs of "orders", newest first, plus a run of something else between. */
const history = [
  {
    runId: 'r3',
    status: 'FAILED',
    createdAt: '2026-12-03T00:00:00.000Z',
    instances: [
      { id: 'new', name: 'orders', status: 'STOPPED', testStatus: 'FAILED' },
    ],
  },
  {
    runId: 'r2',
    status: 'COMPLETED',
    createdAt: '2026-12-02T00:00:00.000Z',
    instances: [
      { id: 'x', name: 'refunds', status: 'STOPPED', testStatus: 'PASSED' },
    ],
  },
  {
    runId: 'r1',
    status: 'COMPLETED',
    createdAt: '2026-12-01T00:00:00.000Z',
    instances: [
      { id: 'old', name: 'orders', status: 'STOPPED', testStatus: 'PASSED' },
    ],
  },
];

const traffic: Record<string, object[]> = {
  old: [
    log('GET', '/health', 200),
    log('POST', '/orders', 201),
    log('POST', '/orders', 201),
    log('GET', '/legacy', 200),
  ],
  new: [
    log('GET', '/health', 200),
    log('POST', '/orders', 201),
    log('POST', '/orders', 500),
    log('GET', '/stock', null),
  ],
};

function diff(params: Record<string, unknown>) {
  const { server, call } = createMockServer();
  registerDiffTraffic(server);
  return call('diff_traffic', params);
}

beforeEach(() => {
  mockCtFetch.mockReset();
  mockCtFetch.mockImplementation(async (url: string) => {
    if (url === '/runs/history') {
      return history;
    }
    const id = url.replace('/logs/http/instance/', '');
    return { logs: traffic[id], total: traffic[id].length };
  });
});

describe('diff_traffic', () => {
  it('shows requests added, removed and with changed status codes', async () => {
    const result = await diff({ definitionName: 'orders' });

    expect(result.isError).toBeUndefined();
    expect(parseContent(result)).toEqual({
      definition: 'orders',
      currentRun: {
        runId: 'r3',
        status: 'FAILED',
        createdAt: '2026-12-03T00:00:00.000Z',
        outcome: 'failed',
        trafficCount: 4,
      },
      previousRun: {
        runId: 'r1',
        status: 'COMPLETED',
        createdAt: '2026-12-01T00:00:00.000Z',
        outcome: 'passed',
        trafficCount: 4,
      },
      diff: {
        added: [
          { method: 'GET', url: '/stock', origin: 'test-agent', target: 'api' },
        ],
        removed: [
          {
            method: 'GET',
            url: '/legacy',
            origin: 'test-agent',
            target: 'api',
          },
        ],
        statusChanged: [
          {
            method: 'POST',
            url: '/orders',
            origin: 'test-agent',
            target: 'api',
            previousStatusCounts: { 201: 2 },
            currentStatusCounts: { 201: 1, 500: 1 },
          },
        ],
      },
    });
  });

  it('is an error with fewer than two runs of the definition', async () => {
    const result = await diff({ definitionName: 'refunds' });

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe(
      'Need at least 2 runs with definition "refunds" to diff. Found 1.',
    );
  });

  it('is an error when traffic cannot be read', async () => {
    mockCtFetch.mockImplementation(async (url: string) => {
      if (url === '/runs/history') {
        return history;
      }
      throw new Error('Control Tower returned 500: oops');
    });

    const result = await diff({ definitionName: 'orders' });

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe('Control Tower returned 500: oops');
  });
});
