jest.mock('../lib/ct-client');
jest.mock('../lib/dokkimi-dir', () => ({
  findDokkimiDir: () => '/project/.dokkimi',
}));

import { ctFetchOrNull } from '../lib/ct-client';
import { registerWatchRun } from './watch-run';
import { createMockServer, parseContent } from './__helpers__/mock-server';

const mockFetch = ctFetchOrNull as jest.Mock;

const passed = { id: 'i1', name: 'a', status: 'STOPPED', testStatus: 'PASSED' };

function watch(params: Record<string, unknown> = {}) {
  const { server, call } = createMockServer();
  registerWatchRun(server);
  return call('watch_run', params);
}

beforeEach(() => {
  mockFetch.mockReset();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('watch_run', () => {
  it('reports a run where every definition passed', async () => {
    mockFetch.mockResolvedValue({
      runId: 'run-1',
      status: 'COMPLETED',
      instances: [passed],
    });

    const result = await watch();

    expect(result.isError).toBe(false);
    expect(parseContent(result)).toEqual({
      runId: 'run-1',
      status: 'COMPLETED',
      summary: {
        total: 1,
        passed: 1,
        failed: 0,
        cancelled: 0,
        notRun: 0,
        running: 0,
      },
      instances: [{ id: 'i1', name: 'a', outcome: 'passed' }],
    });
  });

  it.each([
    [
      'one failed',
      'FAILED',
      { status: 'STOPPED', testStatus: 'FAILED', errorMessage: 'boom' },
      'failed',
      { failed: 1 },
    ],
    [
      'its container failed',
      'FAILED',
      { status: 'FAILED' },
      'failed',
      { failed: 1 },
    ],
    [
      'it was cancelled',
      'CANCELLED',
      { status: 'STOPPED' },
      'cancelled',
      { cancelled: 1 },
    ],
    [
      'it never ran',
      'COMPLETED',
      { status: 'PENDING' },
      'not-run',
      { notRun: 1 },
    ],
  ])('is an error when %s', async (_, runStatus, instance, outcome, count) => {
    mockFetch.mockResolvedValue({
      runId: 'run-1',
      status: runStatus,
      instances: [passed, { id: 'i2', name: 'b', ...instance }],
    });

    const result = await watch();
    const data = parseContent(result);

    expect(result.isError).toBe(true);
    expect(data.summary).toMatchObject({ total: 2, passed: 1, ...count });
    expect(data.instances[1]).toMatchObject({ name: 'b', outcome });
  });

  it('keeps polling while the run is going and reports the final result', async () => {
    mockFetch
      .mockResolvedValueOnce({
        runId: 'run-1',
        status: 'RUNNING',
        instances: [passed, { id: 'i2', name: 'b', status: 'RUNNING' }],
      })
      .mockResolvedValue({
        runId: 'run-1',
        status: 'FAILED',
        instances: [
          passed,
          { id: 'i2', name: 'b', status: 'STOPPED', testStatus: 'FAILED' },
        ],
      });

    const pending = watch({ runId: 'run-1', pollIntervalMs: 1000 });
    await jest.advanceTimersByTimeAsync(1000);
    const result = await pending;

    expect(result.isError).toBe(true);
    expect(parseContent(result).summary).toMatchObject({
      passed: 1,
      failed: 1,
      running: 0,
    });
  });

  it('times out after 10 minutes instead of reporting a running run', async () => {
    mockFetch.mockResolvedValue({
      runId: 'run-1',
      status: 'RUNNING',
      instances: [passed, { id: 'i2', name: 'b', status: 'RUNNING' }],
    });

    const pending = watch({ pollIntervalMs: 30000 });
    await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
    const result = await pending;

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/Timed out/);
  });

  it('is an error when the given run does not exist', async () => {
    mockFetch.mockResolvedValue(null);

    const result = await watch({ runId: 'nope' });

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe('Run nope not found.');
  });

  it('is an error when there is no run yet', async () => {
    mockFetch.mockResolvedValue(null);

    const result = await watch();

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/No run found/);
  });

  it('is an error when Control Tower fails', async () => {
    mockFetch.mockRejectedValue(new Error('Control Tower returned 500: oops'));

    const result = await watch();

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe('Control Tower returned 500: oops');
  });
});
