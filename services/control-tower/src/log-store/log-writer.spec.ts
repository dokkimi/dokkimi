import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Db, LogWriter, openPostgres, openSqlite } from './log-writer';
import type { LogRow } from './log-tables';
import { httpRow, testExecutionRow } from './log-rows';

/**
 * The same contract for both databases the log worker writes to. Postgres
 * runs when DOKKIMI_TEST_POSTGRES_URL names a throwaway database: the suite
 * creates Control Tower's schema in it (self-test init file) and drops it.
 */
const SCHEMA_SQL = path.resolve(
  __dirname,
  '../../../../.dokkimi/control-tower/init-files/schema.sql',
);

interface Target {
  name: string;
  open: () => Promise<{ db: Db; close: () => Promise<void> }>;
}

const targets: Target[] = [
  {
    name: 'SQLite',
    open: async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-logs-spec-'));
      const db = openSqlite(path.join(dir, 'logs.db'));
      return {
        db,
        close: async () => {
          await db.close();
          fs.rmSync(dir, { recursive: true, force: true });
        },
      };
    },
  },
];
const pgUrl = process.env.DOKKIMI_TEST_POSTGRES_URL;
if (pgUrl) {
  targets.push({
    name: 'Postgres',
    open: async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Client } = require('pg');
      const admin = new Client({ connectionString: pgUrl });
      await admin.connect();
      await admin.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
      await admin.query(fs.readFileSync(SCHEMA_SQL, 'utf8'));
      await admin.end();
      const db = openPostgres(pgUrl);
      return { db, close: () => db.close() };
    },
  });
}

describe.each(targets)('LogWriter ($name)', ({ open }) => {
  let db: Db;
  let close: () => Promise<void>;
  let writer: LogWriter;
  const t0 = Date.parse('2026-12-12T10:00:00.000Z');

  beforeEach(async () => {
    ({ db, close } = await open());
    writer = new LogWriter(db);
  });

  afterEach(async () => {
    await close();
  });

  const http = (over: Partial<LogRow> = {}): LogRow => ({
    ...httpRow({ instanceId: 'inst-1', method: 'GET', url: '/users/1' }),
    timestamp: t0,
    ...over,
  });

  it('reads back what it stored, with Dates, parsed JSON and booleans', async () => {
    await writer.insert('http', [
      httpRow({
        logId: 'log-1',
        instanceId: 'inst-1',
        instanceItemId: 'item-1',
        method: 'POST',
        url: '/users',
        statusCode: 201,
        requestBody: { name: 'Ada' },
        responseHeaders: { 'content-type': ['application/json'] },
        isMocked: true,
        origin: 'web',
        target: 'users-api',
        requestSentAt: '2026-12-12T10:00:00.000Z',
        responseReceivedAt: '2026-12-12T10:00:00.250Z',
        timestamp: '2026-12-12T10:00:00.250Z',
      }),
    ]);

    const [row] = await writer.find('http', { instanceId: 'inst-1' });

    expect(typeof row.id).toBe('string');
    expect(row).toMatchObject({
      logId: 'log-1',
      instanceItemId: 'item-1',
      method: 'POST',
      statusCode: 201,
      requestBody: { name: 'Ada' },
      responseBody: null,
      responseHeaders: { 'content-type': ['application/json'] },
      isMocked: true,
      targetId: null,
    });
    expect((row.requestSentAt as Date).toISOString()).toBe(
      '2026-12-12T10:00:00.000Z',
    );
    expect((row.timestamp as Date).toISOString()).toBe(
      '2026-12-12T10:00:00.250Z',
    );
  });

  it('stores a retried delivery once', async () => {
    const log = http({ logId: 'log-1' });
    await writer.insert('http', [log, log]);
    await writer.insert('http', [log]);
    await writer.insert('http', [http({ logId: null }), http({ logId: null })]);

    expect(await writer.count('http', { instanceId: 'inst-1' })).toBe(3);
  });

  it('stores test-execution rows with their variables', async () => {
    await writer.insert('test-execution', [
      testExecutionRow({
        instanceId: 'inst-1',
        eventType: 'STEP_COMPLETED',
        message: 'done',
        stepIndex: 2,
        variables: { userId: 'u-1' },
        timestamp: '2026-12-12T10:00:00.000Z',
      }),
    ]);

    const [row] = await writer.find('test-execution', {});
    expect(row).toMatchObject({
      eventType: 'STEP_COMPLETED',
      stepIndex: 2,
      subStepIndex: null,
      variables: { userId: 'u-1' },
    });
  });

  it('filters, orders and pages', async () => {
    await writer.insert('test-execution', [
      ...[0, 1, 2, 3].map((i) =>
        testExecutionRow({
          instanceId: 'inst-1',
          eventType: i % 2 ? 'STEP_COMPLETED' : 'STEP_STARTED',
          message: `event ${i}`,
          stepIndex: i < 2 ? 0 : 1,
          timestamp: new Date(t0 + i * 1000).toISOString(),
        }),
      ),
      testExecutionRow({
        instanceId: 'inst-2',
        eventType: 'STEP_STARTED',
        message: 'other instance',
        timestamp: new Date(t0).toISOString(),
      }),
    ]);
    const messages = (rows: Record<string, unknown>[]) =>
      rows.map((r) => r.message);

    expect(
      messages(await writer.find('test-execution', { instanceId: 'inst-1' })),
    ).toEqual(['event 0', 'event 1', 'event 2', 'event 3']);
    expect(
      messages(
        await writer.find('test-execution', {
          instanceId: 'inst-1',
          order: 'desc',
          limit: 2,
          offset: 1,
        }),
      ),
    ).toEqual(['event 2', 'event 1']);
    expect(
      messages(
        await writer.find('test-execution', {
          instanceId: 'inst-1',
          eventTypes: ['STEP_COMPLETED'],
          stepIndex: 1,
        }),
      ),
    ).toEqual(['event 3']);
    // from inclusive, to exclusive
    expect(
      messages(
        await writer.find('test-execution', {
          instanceId: 'inst-1',
          from: t0 + 1000,
          to: t0 + 3000,
        }),
      ),
    ).toEqual(['event 1', 'event 2']);
    expect(
      await writer.find('test-execution', { eventTypes: [] }),
    ).toHaveLength(0);
    expect(await writer.count('test-execution', { instanceId: 'inst-1' })).toBe(
      4,
    );
    expect(await writer.count('test-execution', {})).toBe(5);
  });

  it('orders HTTP logs by when the request was sent', async () => {
    await writer.insert('http', [
      http({ url: '/a', requestSentAt: t0 + 2000 }),
      http({ url: '/b', requestSentAt: t0 + 1000 }),
    ]);
    const rows = await writer.find('http', {
      instanceId: 'inst-1',
      orderBy: 'requestSentAt',
      order: 'desc',
    });
    expect(rows.map((r) => r.url)).toEqual(['/a', '/b']);
  });

  it('filters console logs by item', async () => {
    await writer.insert('console', [
      {
        instanceId: 'inst-1',
        instanceItemId: 'a',
        level: 'INFO',
        message: '1',
        timestamp: t0,
      },
      {
        instanceId: 'inst-1',
        instanceItemId: 'b',
        level: 'INFO',
        message: '2',
        timestamp: t0,
      },
    ]);
    const rows = await writer.find('console', {
      instanceId: 'inst-1',
      instanceItemId: 'b',
    });
    expect(rows.map((r) => r.message)).toEqual(['2']);
  });

  it('deletes an instance in chunks, and only that instance', async () => {
    await writer.insert(
      'http',
      Array.from({ length: 7 }, (_, i) => http({ url: `/${i}` })),
    );
    await writer.insert('http', [http({ instanceId: 'inst-2' })]);

    expect(await writer.deleteChunk('http', ['inst-1'], 5)).toBe(5);
    expect(await writer.deleteChunk('http', ['inst-1'], 5)).toBe(2);
    expect(await writer.deleteChunk('http', ['inst-1'], 5)).toBe(0);
    expect(await writer.count('http', {})).toBe(1);
  });

  it('counts drops per instance and kind, and lists every instance with data', async () => {
    await writer.addDrops([
      { instanceId: 'inst-1', kind: 'console', count: 3 },
      { instanceId: 'inst-1', kind: 'http', count: 1 },
    ]);
    await writer.addDrops([
      { instanceId: 'inst-1', kind: 'console', count: 2 },
    ]);
    await writer.addDrops([
      { instanceId: 'inst-3', kind: 'console', count: 1 },
    ]);
    await writer.insert('http', [http({ instanceId: 'inst-2' })]);

    expect(await writer.drops('inst-1')).toEqual({ console: 5, http: 1 });
    expect(await writer.drops('inst-2')).toEqual({});
    expect((await writer.instanceIds()).sort()).toEqual([
      'inst-1',
      'inst-2',
      'inst-3',
    ]);

    await writer.deleteDrops(['inst-1']);
    expect(await writer.drops('inst-1')).toEqual({});
  });

  it('rolls back a batch that fails', async () => {
    await expect(
      writer.insert('console', [
        { instanceId: 'inst-1', level: 'INFO', message: 'ok', timestamp: t0 },
        { instanceId: 'inst-1', level: 'INFO', message: null, timestamp: t0 },
      ]),
    ).rejects.toThrow();
    expect(await writer.count('console', {})).toBe(0);
  });
});

describe('logs.db (SQLite)', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-logs-spec-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('opens WAL with synchronous=NORMAL, and they hold across transactions', async () => {
    const file = path.join(dir, 'logs.db');
    const db = openSqlite(file);
    const writer = new LogWriter(db);
    await writer.insert('console', [
      { instanceId: 'i', level: 'INFO', message: 'm', timestamp: 1 },
    ]);
    expect(await db.all('PRAGMA journal_mode', [])).toEqual([
      { journal_mode: 'wal' },
    ]);
    expect(await db.all('PRAGMA synchronous', [])).toEqual([
      { synchronous: 1 },
    ]);
    await db.close();
  });

  it('migrates once and keeps the data on reopen', async () => {
    const file = path.join(dir, 'logs.db');
    let db = openSqlite(file);
    await new LogWriter(db).insert('console', [
      { instanceId: 'i', level: 'INFO', message: 'm', timestamp: 1 },
    ]);
    await db.close();

    db = openSqlite(file);
    expect(await db.all('PRAGMA user_version', [])).toEqual([
      { user_version: 1 },
    ]);
    expect(await new LogWriter(db).count('console', {})).toBe(1);
    await db.close();
  });

  it('gives the space of deleted logs back', async () => {
    const file = path.join(dir, 'logs.db');
    const db = openSqlite(file);
    const writer = new LogWriter(db);
    const big = 'x'.repeat(2000);
    for (let b = 0; b < 10; b++) {
      await writer.insert(
        'console',
        Array.from({ length: 500 }, () => ({
          instanceId: 'i',
          level: 'INFO',
          message: big,
          timestamp: 1,
        })),
      );
    }
    await db.all('PRAGMA wal_checkpoint(TRUNCATE)', []);
    const full = fs.statSync(file).size;

    while ((await writer.deleteChunk('console', ['i'], 5000)) > 0) {
      // all of it
    }
    while (await db.reclaimStep()) {
      // all free pages
    }
    await db.all('PRAGMA wal_checkpoint(TRUNCATE)', []);

    expect(fs.statSync(file).size).toBeLessThan(full / 5);
    await db.close();
  });
});
