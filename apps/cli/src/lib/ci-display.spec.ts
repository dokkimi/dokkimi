import type { RunStatusInstance, RunStatusResponse } from './run-display';

// ---------------------------------------------------------------------------
// Mocks — must be declared before import so Jest hoists them
// ---------------------------------------------------------------------------

jest.mock('./cli-utils', () => ({
  fetchJson: jest.fn(),
  sleep: jest.fn(() => Promise.resolve()),
  LOST_CONTACT_MS: 50,
}));

jest.mock('./formatting', () => ({
  formatDuration: jest.fn((ms: number) => `${ms}ms`),
}));

import { pollForCompletionCI } from './ci-display';
import { fetchJson, sleep } from './cli-utils';

const mockFetchJson = fetchJson as jest.MockedFunction<typeof fetchJson>;
const mockSleep = sleep as jest.MockedFunction<typeof sleep>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function inst(
  id: string,
  name: string,
  status: string,
  testStatus?: string,
  errorMessage?: string,
): RunStatusInstance {
  return { id, name, status, testStatus, errorMessage };
}

function statusResponse(
  runStatus: string,
  instances: RunStatusInstance[],
): RunStatusResponse {
  return { runId: 'run-1', status: runStatus, instances };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('pollForCompletionCI', () => {
  let logSpy: jest.SpiedFunction<typeof console.log>;

  beforeEach(() => {
    jest.clearAllMocks();
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function output(): string {
    return logSpy.mock.calls.map((c) => String(c[0])).join('\n');
  }

  // Before, a run whose Dokkimi died was polled until the timeout
  it('gives up when Dokkimi stops answering', async () => {
    mockFetchJson.mockResolvedValue(null);

    const result = await pollForCompletionCI('http://ct', 'run-1');

    expect(result.passed).toBe(false);
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('Lost contact with Dokkimi'),
    );
  });

  it('returns passed=true when all instances COMPLETED', async () => {
    mockFetchJson.mockResolvedValueOnce(
      statusResponse('COMPLETED', [
        inst('i1', 'svc-a', 'STOPPED', 'PASSED'),
        inst('i2', 'svc-b', 'STOPPED', 'PASSED'),
      ]),
    );

    const result = await pollForCompletionCI('http://ct', 'run-1');

    expect(result.passed).toBe(true);
    expect(result.runId).toBe('run-1');
    expect(result.instances).toHaveLength(2);
  });

  it('returns passed=false when any instance FAILED', async () => {
    mockFetchJson.mockResolvedValueOnce(
      statusResponse('FAILED', [
        inst('i1', 'svc-a', 'STOPPED', 'PASSED'),
        inst('i2', 'svc-b', 'STOPPED', 'FAILED', 'assertion failed'),
      ]),
    );

    // printFailureDetails will call fetchJson twice (assertions + execLogs)
    mockFetchJson.mockResolvedValueOnce([]); // assertions
    mockFetchJson.mockResolvedValueOnce({ logs: [], total: 0 }); // exec logs

    const result = await pollForCompletionCI('http://ct', 'run-1');

    expect(result.passed).toBe(false);
  });

  it('prints per-instance results with [Dokkimi] prefix', async () => {
    mockFetchJson.mockResolvedValueOnce(
      statusResponse('COMPLETED', [
        inst('i1', 'svc-a', 'STOPPED', 'PASSED'),
        inst('i2', 'svc-b', 'STOPPED', 'PASSED'),
      ]),
    );

    await pollForCompletionCI('http://ct', 'run-1');

    const allOutput = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(allOutput).toContain('[Dokkimi]');
    expect(allOutput).toContain('svc-a');
    expect(allOutput).toContain('svc-b');
  });

  it('prints failure details for failed instances', async () => {
    mockFetchJson.mockResolvedValueOnce(
      statusResponse('FAILED', [
        inst('i1', 'svc-fail', 'STOPPED', 'FAILED', 'test timed out'),
      ]),
    );

    // printFailureDetails: assertions with a failure
    mockFetchJson.mockResolvedValueOnce([
      {
        id: 'a1',
        instanceId: 'i1',
        stepIndex: 0,
        assertionIndex: 0,
        assertionType: 'response.statusCode',
        passed: false,
        expected: 200,
        actual: 500,
        error: null,
        path: 'statusCode',
        operator: 'equals',
        blockIndex: 0,
        resultKind: null,
      },
    ]);
    mockFetchJson.mockResolvedValueOnce({ logs: [], total: 0 }); // exec logs

    await pollForCompletionCI('http://ct', 'run-1');

    const allOutput = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(allOutput).toContain('test timed out');
    expect(allOutput).toContain('expected');
    expect(allOutput).toContain('200');
    expect(allOutput).toContain('received');
    expect(allOutput).toContain('500');
  });

  it('enforces timeout and returns passed=false', async () => {
    // Never return a terminal status — let the timeout trigger
    const _nowOriginal = Date.now;
    let callCount = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => {
      callCount++;
      // First call (runStart) returns 0, subsequent calls return past the timeout
      if (callCount <= 1) {
        return 0;
      }
      return 6000;
    });

    mockFetchJson.mockResolvedValue(
      statusResponse('RUNNING', [inst('i1', 'svc-a', 'RUNNING')]),
    );

    const result = await pollForCompletionCI(
      'http://ct',
      'run-1',
      undefined,
      undefined,
      5000,
    );

    expect(result.passed).toBe(false);

    const allOutput = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(allOutput).toContain('Timed out');

    jest.spyOn(Date, 'now').mockRestore();
  });

  it('handles abort signal', async () => {
    const abort = new AbortController();
    abort.abort();

    const result = await pollForCompletionCI('http://ct', 'run-1', abort);

    expect(result.passed).toBe(false);
    // fetchJson should never have been called since we aborted immediately
    expect(mockFetchJson).not.toHaveBeenCalled();
  });

  // Before, a completed run passed next to an invalid definition
  it('lists invalid definitions, and does not pass with them', async () => {
    const skippedInst = inst('s1', 'skipped-svc', 'INVALID');

    mockFetchJson.mockResolvedValueOnce(
      statusResponse('COMPLETED', [inst('i1', 'svc-a', 'STOPPED', 'PASSED')]),
    );

    const result = await pollForCompletionCI('http://ct', 'run-1', undefined, [
      skippedInst,
    ]);

    expect(result.passed).toBe(false);
    // The invalid definition should appear in allInstances output
    expect(result.instances).toHaveLength(2);
    expect(result.instances.some((i) => i.name === 'skipped-svc')).toBe(true);

    const allOutput = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(allOutput).toContain('skipped-svc');
  });

  it('polls multiple times until terminal status', async () => {
    mockFetchJson
      .mockResolvedValueOnce(
        statusResponse('RUNNING', [inst('i1', 'svc-a', 'RUNNING')]),
      )
      .mockResolvedValueOnce(
        statusResponse('RUNNING', [inst('i1', 'svc-a', 'RUNNING')]),
      )
      .mockResolvedValueOnce(
        statusResponse('COMPLETED', [inst('i1', 'svc-a', 'STOPPED', 'PASSED')]),
      );

    const result = await pollForCompletionCI('http://ct', 'run-1');

    expect(result.passed).toBe(true);
    expect(mockSleep).toHaveBeenCalledTimes(2);
    expect(mockSleep).toHaveBeenCalledWith(2000);
  });

  it('prints summary with passed/failed counts', async () => {
    mockFetchJson.mockResolvedValueOnce(
      statusResponse('FAILED', [
        inst('i1', 'svc-a', 'STOPPED', 'PASSED'),
        inst('i2', 'svc-b', 'STOPPED', 'FAILED'),
      ]),
    );
    mockFetchJson.mockResolvedValueOnce([]); // assertions for svc-b
    mockFetchJson.mockResolvedValueOnce({ logs: [], total: 0 }); // exec logs

    await pollForCompletionCI('http://ct', 'run-1');

    const allOutput = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(allOutput).toContain('1 of 2 definitions passed: 1 failed.');
    expect(allOutput).toContain('Not passed: svc-b');
  });

  // Before, a run that ended early left them out, and so did its JUnit report
  describe('keeps the invalid definitions when the run ends early', () => {
    const invalid = inst('invalid-orders', 'orders', 'INVALID');
    const running = statusResponse('RUNNING', [inst('i1', 'svc-a', 'RUNNING')]);

    it.each([
      [
        'at the timeout',
        () => {
          let now = 0;
          jest.spyOn(Date, 'now').mockImplementation(() => (now += 10));
          mockFetchJson.mockResolvedValue(running);
          return pollForCompletionCI(
            'http://ct',
            'run-1',
            undefined,
            [invalid],
            100,
          );
        },
      ],
      [
        'when Dokkimi stops answering',
        () => {
          mockFetchJson.mockResolvedValue(null);
          return pollForCompletionCI('http://ct', 'run-1', undefined, [
            invalid,
          ]);
        },
      ],
      [
        'when stopped',
        () => {
          const abort = new AbortController();
          mockFetchJson.mockResolvedValueOnce(running);
          mockSleep.mockImplementationOnce(async () => abort.abort());
          return pollForCompletionCI('http://ct', 'run-1', abort, [invalid]);
        },
      ],
    ])('%s', async (_, end) => {
      const result = await end();

      expect(result.passed).toBe(false);
      expect(result.instances.map((i) => i.name)).toContain('orders');
    });
  });

  it('on timeout, names the definitions still running', async () => {
    // Each look at the clock is 10ms on, under the 50ms lost-contact limit
    let now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => (now += 10));
    mockFetchJson.mockResolvedValue(
      statusResponse('RUNNING', [
        inst('i1', 'svc-a', 'STOPPED', 'PASSED'),
        inst('i2', 'svc-b', 'DEPLOYING'),
      ]),
    );

    await pollForCompletionCI('http://ct', 'run-1', undefined, undefined, 100);

    expect(output()).toContain('Timed out');
    expect(output()).toContain('Stuck instances:\n    - svc-b  (DEPLOYING)');
    expect(output()).not.toContain('- svc-a');
  });

  it('without failed assertions, shows the test errors of a failed definition, at most 5', async () => {
    mockFetchJson.mockImplementation(async (url: string) => {
      if (url.endsWith('/status')) {
        return statusResponse('COMPLETED', [
          inst('i1', 'svc-a', 'STOPPED', 'FAILED'),
        ]);
      }
      if (url.includes('/assertion-results/')) {
        return [];
      }
      return {
        logs: [
          { eventType: 'step_start', message: 'GET /orders' },
          ...[1, 2, 3, 4, 5, 6].map((n) => ({
            eventType: 'step_error',
            error: `connect ECONNREFUSED ${n}`,
          })),
        ],
        total: 7,
      };
    });

    await pollForCompletionCI('http://ct', 'run-1');

    expect(output()).toContain('connect ECONNREFUSED 5');
    expect(output()).not.toContain('connect ECONNREFUSED 6');
    expect(output()).not.toContain('GET /orders');
  });

  it('says so when the failure details cannot be fetched, and still finishes', async () => {
    mockFetchJson.mockImplementation(async (url: string) => {
      if (url.endsWith('/status')) {
        return statusResponse('COMPLETED', [
          inst('i1', 'svc-a', 'STOPPED', 'FAILED'),
        ]);
      }
      throw new Error('socket hang up');
    });

    const result = await pollForCompletionCI('http://ct', 'run-1');

    expect(output()).toContain('(could not fetch failure details)');
    expect(result.passed).toBe(false);
  });

  it('shortens long expected and received values', async () => {
    const long = 'x'.repeat(150);
    mockFetchJson.mockImplementation(async (url: string) => {
      if (url.endsWith('/status')) {
        return statusResponse('COMPLETED', [
          inst('i1', 'svc-a', 'STOPPED', 'FAILED'),
        ]);
      }
      if (url.includes('/assertion-results/')) {
        return [
          {
            assertionType: 'response.body',
            passed: false,
            expected: long,
            actual: { items: [long] },
            operator: null,
          },
        ];
      }
      return { logs: [], total: 0 };
    });

    await pollForCompletionCI('http://ct', 'run-1');

    expect(output()).toContain(`response.body  \x1b[90m(equals)`);
    expect(output()).toContain(`expected: \x1b[32m${'x'.repeat(100)}…`);
    expect(output()).toContain(
      `received: \x1b[31m${JSON.stringify({ items: [long] }).slice(0, 100)}…`,
    );
  });
});
