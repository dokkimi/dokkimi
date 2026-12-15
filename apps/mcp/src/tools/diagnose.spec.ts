jest.mock('../lib/ct-client');
jest.mock('../lib/dokkimi-dir', () => ({
  findDokkimiDir: () => '/project/.dokkimi',
}));

import { ctFetch, ctFetchOrNull } from '../lib/ct-client';
import { registerDiagnose } from './diagnose';
import { createMockServer, parseContent } from './__helpers__/mock-server';

const mockCtFetch = ctFetch as jest.Mock;
const mockCtFetchOrNull = ctFetchOrNull as jest.Mock;

const passed = { id: 'i1', name: 'a', status: 'STOPPED', testStatus: 'PASSED' };

function diagnose(params: Record<string, unknown> = {}) {
  const { server, call } = createMockServer();
  registerDiagnose(server);
  return call('diagnose', params);
}

/** Control Tower's logs for i2, which failed an assertion on a 500. */
function storeLogs(url: string) {
  switch (url) {
    case '/logs/assertion-results/instance/i2':
      return [
        {
          stepIndex: 1,
          passed: false,
          path: 'status',
          operator: 'eq',
          expected: 200,
          actual: 500,
          error: null,
        },
        { stepIndex: 0, passed: true, path: 'status', operator: 'eq' },
      ];
    case '/namespaces/instances/i2':
      return {
        id: 'i2',
        items: [
          {
            itemDefinitionName: 'api',
            status: 'RUNNING',
            readinessStatus: 'READY',
          },
          {
            itemDefinitionName: 'postgres',
            status: 'CRASHED',
            readinessStatus: 'NOT_READY',
          },
        ],
      };
    case '/logs/http/instance/i2':
      return {
        total: 2,
        logs: [
          { method: 'GET', url: '/health', statusCode: 200 },
          {
            method: 'POST',
            url: '/orders',
            statusCode: 500,
            origin: 'test-agent',
            target: 'api',
          },
        ],
      };
    case '/logs/console/instance/i2':
      return {
        total: 1,
        logs: [{ level: 'error', message: 'db down', timestamp: 't1' }],
      };
    case '/logs/test-execution/instance/i2':
      return {
        total: 2,
        logs: [
          { eventType: 'step_start', message: 'step 1', error: null },
          {
            eventType: 'step_error',
            stepIndex: 1,
            message: 'step 1 failed',
            error: 'assertion failed',
            errorType: 'assertion',
          },
        ],
      };
  }
  throw new Error(`Control Tower returned 404: ${url}`);
}

beforeEach(() => {
  mockCtFetch.mockReset();
  mockCtFetchOrNull.mockReset();
  mockCtFetch.mockImplementation(async (url: string) => storeLogs(url));
});

describe('diagnose', () => {
  it('diagnoses a failed definition from its logs', async () => {
    mockCtFetchOrNull.mockResolvedValue({
      runId: 'run-1',
      status: 'FAILED',
      instances: [
        passed,
        {
          id: 'i2',
          name: 'b',
          status: 'STOPPED',
          testStatus: 'FAILED',
          errorMessage: 'step 1 failed',
        },
      ],
    });

    const result = await diagnose();

    expect(result.isError).toBeUndefined();
    expect(parseContent(result)).toEqual([
      {
        instanceId: 'i2',
        instanceName: 'b',
        errorMessage: 'step 1 failed',
        containers: {
          notReady: [
            { name: 'postgres', status: 'CRASHED', readiness: 'NOT_READY' },
          ],
        },
        failedAssertions: [
          {
            stepIndex: 1,
            path: 'status',
            operator: 'eq',
            expected: 200,
            actual: 500,
            error: null,
          },
        ],
        errors: [
          {
            stepIndex: 1,
            message: 'step 1 failed',
            error: 'assertion failed',
            errorType: 'assertion',
          },
        ],
        failedRequests: [
          {
            method: 'POST',
            url: '/orders',
            statusCode: 500,
            origin: 'test-agent',
            target: 'api',
          },
        ],
        recentConsole: [
          { level: 'error', message: 'db down', timestamp: 't1' },
        ],
      },
    ]);
  });

  it('diagnoses cancelled and never-run definitions, not only failed ones', async () => {
    mockCtFetchOrNull.mockResolvedValue({
      runId: 'run-1',
      status: 'CANCELLED',
      instances: [
        passed,
        { id: 'i2', name: 'b', status: 'STOPPED' },
        { id: 'i3', name: 'c', status: 'PENDING' },
      ],
    });

    const data = parseContent(await diagnose());

    expect(data.map((d: { instanceName: string }) => d.instanceName)).toEqual([
      'b',
      'c',
    ]);
  });

  it('says the run is still going rather than that all passed', async () => {
    mockCtFetchOrNull.mockResolvedValue({
      runId: 'run-1',
      status: 'RUNNING',
      instances: [passed, { id: 'i2', name: 'b', status: 'RUNNING' }],
    });

    const data = parseContent(await diagnose());

    expect(data.message).toBe(
      'The run is still going: 1 of 2 passed so far, none failed yet.',
    );
  });

  it('says all passed only when every definition passed', async () => {
    mockCtFetchOrNull.mockResolvedValue({
      runId: 'run-1',
      status: 'COMPLETED',
      instances: [passed],
    });

    const data = parseContent(await diagnose());

    expect(data.message).toBe('No failures found. All tests passed.');
  });

  it('still diagnoses when some logs cannot be read', async () => {
    mockCtFetch.mockImplementation(async (url: string) => {
      if (url.startsWith('/logs/assertion-results')) {
        return storeLogs(url);
      }
      throw new Error('Control Tower returned 500: oops');
    });

    const data = parseContent(await diagnose({ instanceId: 'i2' }));

    expect(data).toEqual([
      expect.objectContaining({
        instanceId: 'i2',
        failedAssertions: [expect.objectContaining({ actual: 500 })],
        containers: { notReady: [] },
        failedRequests: [],
      }),
    ]);
  });

  it('is an error when there is no run yet', async () => {
    mockCtFetchOrNull.mockResolvedValue(null);

    const result = await diagnose();

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/No run found/);
  });

  it('is an error when Control Tower fails', async () => {
    mockCtFetchOrNull.mockRejectedValue(
      new Error('Control Tower returned 500: oops'),
    );

    const result = await diagnose();

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe('Control Tower returned 500: oops');
  });
});
