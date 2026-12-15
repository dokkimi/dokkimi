jest.mock('./cli-utils', () => ({ fetchJson: jest.fn() }));

import { buildRunMenuItems, fetchAllRuns } from './run-picker';
import { fetchJson } from './cli-utils';
import type { LatestRunResponse } from './inspect-types';

const mockFetchJson = fetchJson as jest.Mock;
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;

function run(
  runId: string,
  projectPath: string | null,
  status: string,
  instanceIds: string[],
  minutesAgo: number,
): LatestRunResponse {
  return {
    runId,
    projectPath,
    status,
    createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    completedAt: null,
    instances: instanceIds.map((id) => ({ id, name: id, status: 'STOPPED' })),
  };
}

/** Labels without colours or padding runs */
function labels(items: { label: string }[]): string[] {
  return items.map((i) => i.label.replace(ANSI, '').replace(/\s+/g, ' '));
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date('2026-03-10T12:00:00Z') });
  mockFetchJson.mockResolvedValue(null);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('buildRunMenuItems', () => {
  it('groups runs by project under headings that cannot be picked', async () => {
    const runs = [
      run('run-3', '/shop', 'COMPLETED', ['i-1'], 0),
      run('run-2', '/blog', 'FAILED', ['i-2', 'i-3'], 5),
      run('run-1', '/shop', 'CANCELLED', [], 30),
      run('run-0', null, 'RUNNING', ['i-4'], 45),
    ];

    const items = await buildRunMenuItems('http://ct', runs);

    expect(labels(items)).toEqual([
      '/shop',
      ' ✓ just now PASSED 1 instance',
      ' ○ 30m ago CANCELLED 0 instances',
      '',
      '/blog',
      ' ✗ 5m ago FAILED 2 instances',
      '',
      '(no project)',
      ' · 45m ago RUNNING 1 instance',
    ]);
    expect(items.filter((i) => !i.disabled).map((i) => i.value.runId)).toEqual([
      'run-3',
      'run-1',
      'run-2',
      'run-0',
    ]);
  });

  it("shows each run's pending baselines, counting an unanswered instance as none", async () => {
    mockFetchJson.mockImplementation(async (url: string) => {
      if (url.includes('/instance/i-1/')) {
        return { pending: [{ id: 'a' }, { id: 'b' }] };
      }
      if (url.includes('/instance/i-2/')) {
        return { pending: [{ id: 'c' }] };
      }
      return null;
    });
    const runs = [
      run('run-2', '/shop', 'FAILED', ['i-1', 'i-2', 'i-3'], 0),
      run('run-1', '/shop', 'COMPLETED', ['i-4'], 0),
    ];

    const items = await buildRunMenuItems('http://ct', runs);

    expect(labels(items)[1]).toMatch(/3 instances · 3 baselines$/);
    expect(labels(items)[2]).toMatch(/1 instance$/);
  });
});

describe('fetchAllRuns', () => {
  it('is null when there are no runs', async () => {
    mockFetchJson.mockResolvedValue([]);

    expect(await fetchAllRuns('http://ct')).toBeNull();
  });

  it('is null when Control Tower does not answer', async () => {
    expect(await fetchAllRuns('http://ct')).toBeNull();
  });
});
