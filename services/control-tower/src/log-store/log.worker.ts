/**
 * Log worker: owns the log tables (logs.db, or Postgres in Control Tower's
 * self-tests) and writes the records `LogStoreService` hands it, in batches:
 * one transaction per up to 500 rows of a kind, or whatever arrived within
 * 100 ms. On the main thread each record was its own transaction and disk
 * sync, and froze Control Tower while the disk answered.
 *
 * Everything that touches the database runs one task at a time, in the order
 * it arrived: a flush sees every row enqueued before it, and reads happen
 * between batches, never inside one.
 */
import { workerData, parentPort } from 'node:worker_threads';
import { log, serialize, serve } from '../workers/worker-host';
import { LOG_KINDS, LogKind, LogRow, rowBytes } from './log-tables';
import {
  Db,
  DropCount,
  ID_GROUP,
  LogFilter,
  LogQuery,
  LogWriter,
  openPostgres,
  openSqlite,
} from './log-writer';
import type { LogWorkerData } from './log-store.service';

const BATCH_ROWS = 500;
const BATCH_MS = 100;
const DELETE_CHUNK = 5000;

const { databaseUrl, logsPath } = workerData as LogWorkerData;
let db: Db;
let writer: LogWriter;

const pending = Object.fromEntries(
  LOG_KINDS.map((k) => [k, [] as LogRow[]]),
) as Record<LogKind, LogRow[]>;
const timers: Partial<Record<LogKind, NodeJS.Timeout>> = {};
const commitQueued: Partial<Record<LogKind, boolean>> = {};

let chain: Promise<unknown> = Promise.resolve();
/** Runs `fn` after every task queued before it */
function task<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn);
  chain = p.catch(() => undefined);
  return p;
}

function schedule(kind: LogKind): void {
  if (pending[kind].length >= BATCH_ROWS) {
    clearTimeout(timers[kind]);
    timers[kind] = undefined;
    queueCommit(kind);
  } else if (pending[kind].length > 0 && !timers[kind] && !commitQueued[kind]) {
    timers[kind] = setTimeout(() => {
      timers[kind] = undefined;
      queueCommit(kind);
    }, BATCH_MS);
  }
}

/** One batch per task, so reads and flushes interleave with a long backlog */
function queueCommit(kind: LogKind): void {
  if (commitQueued[kind]) {
    return;
  }
  commitQueued[kind] = true;
  void task(async () => {
    commitQueued[kind] = false;
    await commitBatch(kind);
    schedule(kind);
  });
}

async function commitBatch(kind: LogKind): Promise<void> {
  const batch = pending[kind].splice(0, BATCH_ROWS);
  if (batch.length === 0) {
    return;
  }
  const t0 = performance.now();
  let failed = 0;
  try {
    await writer.insert(kind, batch);
  } catch (err) {
    failed = batch.length;
    log(
      'error',
      `Couldn't store ${batch.length} ${kind} log(s): ${serialize(err).message}`,
    );
    await writer.addDrops(countByInstance(kind, batch)).catch(() => undefined);
  }
  parentPort!.postMessage({
    type: 'committed',
    kind,
    rows: batch.length,
    bytes: batch.reduce((n, r) => n + rowBytes(r), 0),
    failed,
    ms: performance.now() - t0,
  });
}

/** Every row enqueued so far, committed */
async function commitAll(): Promise<void> {
  for (const kind of LOG_KINDS) {
    clearTimeout(timers[kind]);
    timers[kind] = undefined;
    while (pending[kind].length > 0) {
      await commitBatch(kind);
    }
  }
}

function countByInstance(kind: LogKind, rows: LogRow[]): DropCount[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const id = String(r.instanceId);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].map(([instanceId, count]) => ({
    instanceId,
    kind,
    count,
  }));
}

/** In chunks, each its own task, so writes keep flowing while a large run is deleted */
async function deleteInstances(instanceIds: string[]): Promise<void> {
  for (let i = 0; i < instanceIds.length; i += ID_GROUP) {
    const group = instanceIds.slice(i, i + ID_GROUP);
    for (const kind of LOG_KINDS) {
      while (
        (await task(() => writer.deleteChunk(kind, group, DELETE_CHUNK))) ===
        DELETE_CHUNK
      ) {
        // more to delete
      }
    }
  }
  await task(() => writer.deleteDrops(instanceIds));
  while (await task(() => db.reclaimStep())) {
    // more free pages to give back
  }
}

serve(
  async () => {
    db = databaseUrl.startsWith('file:')
      ? openSqlite(logsPath)
      : openPostgres(databaseUrl);
    writer = new LogWriter(db);
    return {
      enqueue: ({ kind, rows }: { kind: LogKind; rows: LogRow[] }) => {
        for (const r of rows) {
          pending[kind].push(r);
        }
        schedule(kind);
      },
      flush: () => task(commitAll).then(() => null),
      query: ({ kind, query }: { kind: LogKind; query: LogQuery }) =>
        task(async () => ({
          logs: await writer.find(kind, query),
          total: await writer.count(kind, query),
        })),
      find: ({ kind, query }: { kind: LogKind; query: LogQuery }) =>
        task(() => writer.find(kind, query)),
      count: ({ kind, filter }: { kind: LogKind; filter: LogFilter }) =>
        task(() => writer.count(kind, filter)),
      deleteInstances: ({ instanceIds }: { instanceIds: string[] }) =>
        deleteInstances(instanceIds).then(() => null),
      instanceIds: () => task(() => writer.instanceIds()),
      addDrops: ({ drops }: { drops: DropCount[] }) =>
        task(() => writer.addDrops(drops)).then(() => null),
      drops: ({ instanceId }: { instanceId: string }) =>
        task(() => writer.drops(instanceId)),
    };
  },
  async () => {
    await task(commitAll);
    await db?.close();
  },
);
