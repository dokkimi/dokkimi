jest.mock('../lib/ct-client');
jest.mock('../lib/dokkimi-dir', () => ({
  findDokkimiDir: () => '/project/.dokkimi',
}));

import { ctFetch } from '../lib/ct-client';
import { registerGetRunHistory } from './get-run-history';
import { createMockServer, parseContent } from './__helpers__/mock-server';

const mockCtFetch = ctFetch as jest.Mock;

function history(params: Record<string, unknown> = {}) {
  const { server, call } = createMockServer();
  registerGetRunHistory(server);
  return call('get_run_history', params);
}

const run = (runId: string, status: string, instances: object[]) => ({
  runId,
  status,
  createdAt: '2026-12-01T10:00:00.000Z',
  completedAt: status === 'RUNNING' ? null : '2026-12-01T10:05:00.000Z',
  instances,
});

beforeEach(() => {
  mockCtFetch.mockReset();
});

describe('get_run_history', () => {
  it('counts every outcome in each run', async () => {
    // Only this project's history, as many runs as asked for
    mockCtFetch.mockImplementation(async (_url, params) => {
      if (params.projectPath !== '/project' || params.limit !== '4') {
        return [];
      }
      return [
        run('r4', 'RUNNING', [
          { id: 'a', name: 'a', status: 'STOPPED', testStatus: 'PASSED' },
          { id: 'b', name: 'b', status: 'RUNNING' },
        ]),
        run('r3', 'CANCELLED', [
          { id: 'a', name: 'a', status: 'STOPPED', testStatus: 'PASSED' },
          { id: 'b', name: 'b', status: 'STOPPED' },
        ]),
        run('r2', 'FAILED', [
          { id: 'a', name: 'a', status: 'STOPPED', testStatus: 'FAILED' },
          { id: 'b', name: 'b', status: 'PENDING' },
        ]),
        run('r1', 'COMPLETED', [
          { id: 'a', name: 'a', status: 'STOPPED', testStatus: 'PASSED' },
        ]),
      ];
    });

    const result = await history({ limit: 4 });
    const summaries = parseContent(result).map(
      (r: { runId: string; summary: object }) => [r.runId, r.summary],
    );

    expect(result.isError).toBeUndefined();
    const s = (counts: object) => ({
      total: 2,
      passed: 0,
      failed: 0,
      cancelled: 0,
      notRun: 0,
      running: 0,
      ...counts,
    });
    expect(summaries).toEqual([
      ['r4', s({ passed: 1, running: 1 })],
      ['r3', s({ passed: 1, cancelled: 1 })],
      ['r2', s({ failed: 1, notRun: 1 })],
      ['r1', s({ total: 1, passed: 1 })],
    ]);
  });

  it('keeps each run status and timing', async () => {
    mockCtFetch.mockResolvedValue([run('r1', 'RUNNING', [])]);

    expect(parseContent(await history())).toEqual([
      expect.objectContaining({
        runId: 'r1',
        status: 'RUNNING',
        createdAt: '2026-12-01T10:00:00.000Z',
        completedAt: null,
      }),
    ]);
  });

  it('says when there is no history', async () => {
    mockCtFetch.mockResolvedValue([]);

    const result = await history();

    expect(result.isError).toBeUndefined();
    expect(parseContent(result).message).toMatch(/No run history found/);
  });

  it('is an error when Control Tower fails', async () => {
    mockCtFetch.mockRejectedValue(
      new Error(
        'Control Tower is not running. Start Dokkimi with `dokkimi status` first.',
      ),
    );

    const result = await history();

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/not running/);
  });
});
