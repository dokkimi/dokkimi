import { ServiceUnavailableException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LogStoreService } from './log-store.service';
import type { LogRow } from './log-tables';

// LogStoreService with a real log worker on a temp logs.db
describe('LogStoreService', () => {
  let dir: string;
  let stores: LogStoreService[];
  const prisma = { namespaceInstance: { findMany: jest.fn() } };

  const open = async (dbDir = dir) => {
    const store = new LogStoreService(
      { get: () => `file:${path.join(dbDir, 'dokkimi.db')}` } as any,
      prisma as any,
    );
    await store.onModuleInit();
    stores.push(store);
    return store;
  };

  const line = (instanceId: string, n: number): LogRow => ({
    instanceId,
    instanceItemId: null,
    level: 'INFO',
    message: `line ${n}`,
    timestamp: 1_700_000_000_000 + n,
  });

  const until = async (check: () => Promise<boolean>) => {
    for (let i = 0; i < 100 && !(await check()); i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-logstore-spec-'));
    stores = [];
    prisma.namespaceInstance.findMany.mockReset().mockResolvedValue([]);
  });

  afterEach(async () => {
    for (const s of stores) {
      await s.onModuleDestroy();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('stores rows in logs.db next to dokkimi.db; a flush waits for them', async () => {
    const store = await open();

    expect(
      store.enqueue('console', [line('inst-1', 1), line('inst-1', 2)]),
    ).toBe('ok');
    expect(await store.flush()).toEqual({ timedOut: false });

    const { logs, total } = await store.query('console', {
      instanceId: 'inst-1',
      order: 'desc',
    });
    expect(total).toBe(2);
    expect(logs.map((l) => l.message)).toEqual(['line 2', 'line 1']);
    expect(fs.existsSync(path.join(dir, 'logs.db'))).toBe(true);
  });

  it('refuses rows past the in-flight bound (the endpoint answers 429)', async () => {
    const store = await open();
    const rows = Array.from({ length: 50_000 }, (_, i) => line('inst-1', i));

    expect(store.enqueue('console', rows)).toBe('ok');
    expect(store.enqueue('console', [line('inst-1', 50_000)])).toBe('busy');
    // Other kinds have their own bound
    expect(
      store.enqueue('test-execution', [
        {
          instanceId: 'inst-1',
          eventType: 'STEP_STARTED',
          message: 'm',
          variables: '{}',
          timestamp: 1,
        },
      ]),
    ).toBe('ok');

    await store.flush();
    expect(store.enqueue('console', [line('inst-1', 50_001)])).toBe('ok');
    expect(store.status().refusedRows).toBe(1);
  });

  it('writes everything it accepted before shutting down', async () => {
    const store = await open();
    for (let i = 0; i < 20; i++) {
      store.enqueue(
        'console',
        Array.from({ length: 100 }, (_, j) => line('inst-1', i * 100 + j)),
      );
    }

    await store.onModuleDestroy();
    stores.pop();
    expect(store.enqueue('console', [line('inst-1', 0)])).toBe('unavailable');

    const reopened = await open();
    expect(await reopened.count('console', { instanceId: 'inst-1' })).toBe(
      2000,
    );
  });

  it("deletes instances' logs in the background", async () => {
    const store = await open();
    store.enqueue('console', [line('inst-1', 1), line('inst-2', 2)]);
    await store.flush();

    store.deleteInstances(['inst-1']);

    await until(async () => (await store.count('console', {})) === 1);
    expect(await store.count('console', { instanceId: 'inst-1' })).toBe(0);
    expect(await store.count('console', { instanceId: 'inst-2' })).toBe(1);
  });

  it('deletes the logs of instances that no longer exist, at startup', async () => {
    const first = await open();
    first.enqueue('console', [line('gone', 1), line('live', 2)]);
    first.countDrop('gone-too', 'console');
    await first.flush();
    await first.onModuleDestroy();
    stores.pop();

    prisma.namespaceInstance.findMany.mockResolvedValue([{ id: 'live' }]);
    const store = await open();
    await store.onApplicationBootstrap();

    expect(prisma.namespaceInstance.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: expect.arrayContaining(['gone', 'live', 'gone-too']) },
      },
      select: { id: true },
    });
    await until(async () => (await store.count('console', {})) === 1);
    expect(await store.count('console', { instanceId: 'live' })).toBe(1);
    expect(await store.dropped('gone-too')).toEqual({});
  });

  it('counts lines nobody can resend', async () => {
    const store = await open();
    store.countDrop('inst-1', 'console', 2);
    store.countDrop('inst-1', 'console');

    expect(await store.dropped('inst-1')).toEqual({ console: 3 });
    expect(store.status().droppedRows).toBe(3);
  });

  it("keeps Control Tower running when logs.db can't be opened", async () => {
    // A directory where the file should be
    fs.mkdirSync(path.join(dir, 'logs.db'));
    const store = await open();

    expect(store.enqueue('console', [line('inst-1', 1)])).toBe('unavailable');
    await expect(store.count('console', {})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(store.status().status).toBe('unavailable');
    expect(await store.flush()).toEqual({ timedOut: false });
  });
});
