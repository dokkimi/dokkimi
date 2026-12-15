// The review screens of `dokkimi baselines`, on real files in a temp project.
// Faked: the menu and key presses (the terminal), opening an image (the
// desktop), and Control Tower's verdict endpoint (fetch).
jest.mock('../lib/menu', () => ({ selectMenu: jest.fn() }));
jest.mock('../lib/terminal', () => ({ exitAltScreen: jest.fn() }));
jest.mock('../lib/editor', () => ({ openFile: jest.fn() }));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { testListView } from './baselines-views';
import type { PendingItem, WriteContext } from './baselines-ops';
import type { ArtifactRow } from '../lib/inspect-types';
import { selectMenu } from '../lib/menu';
import { exitAltScreen } from '../lib/terminal';
import { openFile } from '../lib/editor';

const mockMenu = selectMenu as jest.Mock;

let tmp: string;
let ctx: WriteContext;
let keys: string[];
let screen: string;
let fetchSpy: jest.SpyInstance;
const stdin = process.stdin as NodeJS.ReadStream & { setRawMode?: unknown };
const originalSetRawMode = stdin.setRawMode;

/** A pending capture of `test`; its file exists unless `captured` is false */
function pending(
  test: string,
  name: string,
  overrides: Partial<ArtifactRow> = {},
  captured = true,
): PendingItem {
  const uri = `captures/${test}-${name}.png`;
  if (captured) {
    fs.mkdirSync(path.join(ctx.storageDir, 'captures'), { recursive: true });
    fs.writeFileSync(path.join(ctx.storageDir, uri), `new ${name}`);
  }
  return {
    instanceId: `inst-${test}`,
    instanceName: test,
    artifact: {
      id: `art-${test}-${name}`,
      instanceId: `inst-${test}`,
      stepIndex: 0,
      subStepIndex: 0,
      type: 'screenshot',
      name,
      uri,
      verdict: 'no-baseline',
      createdAt: '2026-01-01T00:00:00Z',
      ...overrides,
    },
  };
}

/** The next menu picks the entry whose label contains `text` */
function pick(text: string) {
  mockMenu.mockImplementationOnce(
    async (items: { label: string; value: unknown }[]) => {
      const index = items.findIndex((i) => i.label.includes(text));
      return { value: items[index].value, index };
    },
  );
}

/** The next menu gets A (approve all) */
function approveAllInMenu() {
  mockMenu.mockImplementationOnce(async (items: { value: unknown }[]) => ({
    value: items[0].value,
    index: 0,
    action: 'approve-all',
  }));
}

/** The verdicts sent to Control Tower, as [artifactId, verdict] */
function verdicts(): [string, string][] {
  return fetchSpy.mock.calls.map(([url, init]) => [
    String(url).match(/artifacts\/(.+)\/verdict/)![1],
    JSON.parse(init.body).verdict,
  ]);
}

beforeEach(() => {
  jest.clearAllMocks();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'baselines-views-'));
  fs.mkdirSync(path.join(tmp, '.dokkimi/shop/baselines'), { recursive: true });
  ctx = {
    sourceByName: new Map([
      ['checkout', path.join(tmp, '.dokkimi/shop/checkout.yaml')],
      ['login', path.join(tmp, '.dokkimi/shop/login.yaml')],
    ]),
    storageDir: path.join(tmp, 'storage'),
    ctUrl: 'http://ct',
  };
  // Leaving a menu is the default, so a test can't loop forever
  mockMenu.mockResolvedValue(null);

  screen = '';
  jest.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    screen += String(chunk);
    return true;
  });
  fetchSpy = jest
    .spyOn(global, 'fetch')
    .mockImplementation(async () => new Response(null));

  // Each key listener the detail view adds gets the next key
  keys = [];
  stdin.setRawMode = jest.fn();
  jest.spyOn(stdin, 'resume').mockReturnValue(stdin);
  jest.spyOn(stdin, 'setEncoding').mockReturnValue(stdin);
  jest.spyOn(stdin, 'removeListener').mockReturnValue(stdin);
  jest.spyOn(stdin, 'on').mockImplementation(((
    event: string,
    cb: (key: string) => void,
  ) => {
    const key = keys.shift();
    if (event === 'data' && key !== undefined) {
      setImmediate(() => cb(key));
    }
    return stdin;
  }) as typeof stdin.on);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  stdin.setRawMode = originalSetRawMode;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const baseline = (name: string) =>
  path.join(tmp, '.dokkimi/shop/baselines', `${name}.png`);

describe('testListView', () => {
  it("approving a baseline writes the capture into the definition's baselines and marks it approved", async () => {
    const items = [pending('checkout', 'cart')];
    pick('checkout');
    pick('cart');
    keys = ['y'];

    const result = await testListView(items, ctx);

    expect(result).toEqual({ approved: 1, skipped: 0 });
    expect(fs.readFileSync(baseline('cart'), 'utf-8')).toBe('new cart');
    expect(verdicts()).toEqual([['art-checkout-cart', 'approved']]);
  });

  it('skipping marks it skipped and writes nothing', async () => {
    const items = [pending('checkout', 'cart')];
    pick('checkout');
    pick('cart');
    keys = ['s'];

    const result = await testListView(items, ctx);

    expect(result).toEqual({ approved: 0, skipped: 1 });
    expect(fs.existsSync(baseline('cart'))).toBe(false);
    expect(verdicts()).toEqual([['art-checkout-cart', 'skipped']]);
  });

  it('shows why an approval failed, marks nothing, and keeps the baseline pending', async () => {
    const items = [pending('checkout', 'cart', {}, false)];
    pick('checkout');
    pick('cart');
    keys = ['y', 'q'];

    const result = await testListView(items, ctx);

    expect(result).toEqual({ approved: 0, skipped: 0 });
    expect(screen).toContain(
      'Not approved: the captured screenshot is gone (the run was cleaned up)',
    );
    expect(verdicts()).toEqual([]);
    // Back in the list, the baseline is still there
    expect(mockMenu.mock.calls[2][0]).toHaveLength(1);
  });

  it("approving all of one test's baselines leaves the other tests pending", async () => {
    const items = [
      pending('checkout', 'cart'),
      pending('checkout', 'payment'),
      pending('login', 'form'),
    ];
    pick('checkout');
    approveAllInMenu();

    const result = await testListView(items, ctx);

    expect(result).toEqual({ approved: 2, skipped: 0 });
    expect(verdicts()).toEqual([
      ['art-checkout-cart', 'approved'],
      ['art-checkout-payment', 'approved'],
    ]);
    const [testList, title] = mockMenu.mock.calls[2];
    expect(testList.map((i: { label: string }) => i.label)).toEqual([
      expect.stringContaining('login'),
    ]);
    expect(title).toBe('Pending baselines (1 test, 1 remaining)');
    expect(items).toHaveLength(1);
  });

  it('opening a changed baseline shows the current baseline and the new capture', async () => {
    fs.writeFileSync(baseline('cart'), 'old cart');
    const items = [pending('checkout', 'cart', { verdict: 'fail' })];
    pick('checkout');
    pick('cart');
    keys = ['o', 'q'];

    await testListView(items, ctx);

    const opened = (openFile as jest.Mock).mock.calls.map(([p]) => p);
    expect(opened.map((p: string) => path.basename(p))).toEqual([
      'cart--current.png',
      'cart--incoming.png',
    ]);
    expect(fs.readFileSync(opened[0], 'utf-8')).toBe('old cart');
    expect(fs.readFileSync(opened[1], 'utf-8')).toBe('new cart');
    expect(verdicts()).toEqual([]);
  });

  it('Ctrl-C leaves the review screen and exits 0', async () => {
    const exited = new Promise((resolve) => {
      jest.spyOn(process, 'exit').mockImplementation(resolve as never);
    });
    pick('checkout');
    pick('cart');
    keys = ['\x03'];

    void testListView([pending('checkout', 'cart')], ctx);

    expect(await exited).toBe(0);
    expect(exitAltScreen).toHaveBeenCalled();
    expect(verdicts()).toEqual([]);
  });
});
