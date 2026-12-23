import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as path from 'node:path';
import { WorkerClient } from '../workers/worker-client';
import { PrismaService } from '../prisma/prisma.service';
import { LOG_KINDS, LogKind, LogRecords, LogRow, rowBytes } from './log-tables';
import type { DropCount, LogFilter, LogQuery } from './log-writer';

export interface LogWorkerData {
  databaseUrl: string;
  /** logs.db, next to dokkimi.db (unused on Postgres) */
  logsPath: string;
}

/**
 * - ok: the worker will store the rows
 * - busy: too much is waiting to be written; the sender should retry (429)
 * - unavailable: the log store isn't running or is shutting down (503)
 */
export type EnqueueResult = 'ok' | 'busy' | 'unavailable';

// Rows and bytes accepted but not yet written. Past these, senders get a 429.
const MAX_IN_FLIGHT_ROWS: Record<LogKind, number> = {
  http: 10_000,
  console: 50_000,
  database: 10_000,
  message: 10_000,
  'test-execution': 10_000,
};
const MAX_IN_FLIGHT_BYTES = 256 * 1024 * 1024;
const FLUSH_TIMEOUT_MS = 10_000;
const DROPS_INTERVAL_MS = 1_000;
const STATS_INTERVAL_MS = 10_000;

/**
 * Stored logs (HTTP, console, DB, message, test-execution), kept by the log
 * worker (log.worker.ts) in logs.db, apart from run state. Nothing here
 * touches the database on the main thread: `enqueue` hands rows to the
 * worker and returns, reads and flushes await the worker's answer.
 */
@Injectable()
export class LogStoreService
  implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(LogStoreService.name);
  private readonly worker: WorkerClient;
  private failure: string | null = null;
  private accepting = true;
  private readonly inFlightRows = Object.fromEntries(
    LOG_KINDS.map((k) => [k, 0]),
  ) as Record<LogKind, number>;
  private inFlightBytes = 0;
  private lastCommitAt = 0;
  /** Lines dropped in this process (the collector's), not yet sent to the worker */
  private readonly drops = new Map<string, DropCount>();
  private readonly totals = { refused: 0, dropped: 0 };
  private readonly window = {
    stored: Object.fromEntries(LOG_KINDS.map((k) => [k, 0])) as Record<
      LogKind,
      number
    >,
    refused: 0,
    slowestMs: 0,
  };
  private timers: NodeJS.Timeout[] = [];

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const databaseUrl = config.get<string>('DATABASE_URL')!;
    const logsPath = databaseUrl.startsWith('file:')
      ? path.join(path.dirname(databaseUrl.slice('file:'.length)), 'logs.db')
      : '';
    this.worker = new WorkerClient('LogWorker', {
      dir: __dirname,
      entry: 'log.worker',
      workerData: { databaseUrl, logsPath } satisfies LogWorkerData,
      onMessage: (msg) => this.onWorkerMessage(msg),
      onCrash: () => this.onWorkerCrash(),
    });
  }

  async onModuleInit() {
    try {
      await this.worker.start();
    } catch (err) {
      // Runs still work; their logs aren't stored, and say so
      this.failure = err instanceof Error ? err.message : String(err);
      this.logger.error(`Log store unavailable: ${this.failure}`);
    }
    this.timers.push(
      setInterval(() => this.sendDrops(), DROPS_INTERVAL_MS).unref(),
      setInterval(() => this.logStats(), STATS_INTERVAL_MS).unref(),
    );
  }

  /** Logs of instances deleted while Control Tower was down (or between the two deletes) */
  async onApplicationBootstrap() {
    if (!this.worker.running) {
      return;
    }
    try {
      const ids = await this.worker.call<string[]>('instanceIds');
      const live = new Set<string>();
      for (let i = 0; i < ids.length; i += 500) {
        const found = await this.prisma.namespaceInstance.findMany({
          where: { id: { in: ids.slice(i, i + 500) } },
          select: { id: true },
        });
        found.forEach((f) => live.add(f.id));
      }
      const orphans = ids.filter((id) => !live.has(id));
      if (orphans.length > 0) {
        this.logger.log(
          `Deleting the logs of ${orphans.length} instance(s) that no longer exist`,
        );
        this.deleteInstances(orphans);
      }
    } catch (err) {
      this.logger.warn(`Orphaned log cleanup failed: ${err}`);
    }
  }

  /** Stops accepting, writes everything accepted, then closes logs.db */
  async onModuleDestroy() {
    this.accepting = false;
    this.timers.forEach(clearInterval);
    if (this.worker.running) {
      const { timedOut } = await this.flush();
      if (timedOut) {
        this.logger.warn(
          `Shutting down with ${this.inFlightTotal()} log row(s) not yet written; they are lost`,
        );
      }
    }
    await this.worker.stop();
  }

  /** Hands rows to the worker, unless too much is already waiting to be written */
  enqueue(kind: LogKind, rows: LogRow[]): EnqueueResult {
    if (!this.accepting || !this.worker.running) {
      return 'unavailable';
    }
    let bytes = 0;
    for (const r of rows) {
      bytes += rowBytes(r);
    }
    if (
      this.inFlightRows[kind] + rows.length > MAX_IN_FLIGHT_ROWS[kind] ||
      this.inFlightBytes + bytes > MAX_IN_FLIGHT_BYTES
    ) {
      this.totals.refused += rows.length;
      this.window.refused += rows.length;
      return 'busy';
    }
    this.inFlightRows[kind] += rows.length;
    this.inFlightBytes += bytes;
    this.worker.post('enqueue', { kind, rows });
    return 'ok';
  }

  /** For a line nobody can resend (the collector's): counted and shown with the instance's logs */
  countDrop(instanceId: string, kind: LogKind, count = 1): void {
    const key = `${instanceId}\0${kind}`;
    const d = this.drops.get(key) ?? { instanceId, kind, count: 0 };
    d.count += count;
    this.drops.set(key, d);
    this.totals.dropped += count;
  }

  /** Resolves once every row enqueued before the call is written, or after the timeout */
  async flush(timeoutMs = FLUSH_TIMEOUT_MS): Promise<{ timedOut: boolean }> {
    if (!this.worker.running) {
      return { timedOut: false };
    }
    this.sendDrops();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((r) => {
      timer = setTimeout(() => r('timeout'), timeoutMs);
    });
    try {
      const result = await Promise.race([
        this.worker.call('flush').catch((err) => {
          this.logger.warn(`Log flush failed: ${err}`);
        }),
        timeout,
      ]);
      return { timedOut: result === 'timeout' };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Rows and the total matching the query, as the log endpoints return them */
  query<K extends LogKind>(
    kind: K,
    query: LogQuery,
  ): Promise<{ logs: LogRecords[K][]; total: number }> {
    return this.call('query', { kind, query });
  }

  find<K extends LogKind>(kind: K, query: LogQuery): Promise<LogRecords[K][]> {
    return this.call('find', { kind, query });
  }

  count(kind: LogKind, filter: LogFilter): Promise<number> {
    return this.call('count', { kind, filter });
  }

  /** Lines of the instance that were lost, by kind */
  dropped(instanceId: string): Promise<Partial<Record<LogKind, number>>> {
    this.sendDrops();
    return this.call('drops', { instanceId });
  }

  /** Deletes the instances' logs in the background, a chunk at a time */
  deleteInstances(instanceIds: string[]): void {
    if (instanceIds.length === 0 || !this.worker.running) {
      return;
    }
    this.worker
      .call('deleteInstances', { instanceIds })
      .catch((err) => this.logger.warn(`Deleting logs failed: ${err}`));
  }

  status() {
    return {
      status: this.worker.running ? ('ok' as const) : ('unavailable' as const),
      ...(this.failure ? { error: this.failure } : {}),
      inFlightRows: this.inFlightTotal(),
      inFlightBytes: this.inFlightBytes,
      lastCommitAgeMs: this.lastCommitAt
        ? Date.now() - this.lastCommitAt
        : null,
      refusedRows: this.totals.refused,
      droppedRows: this.totals.dropped,
    };
  }

  private call<T>(op: string, payload: unknown): Promise<T> {
    if (!this.worker.running) {
      return Promise.reject(
        new ServiceUnavailableException(
          `Log store unavailable${this.failure ? `: ${this.failure}` : ''}`,
        ),
      );
    }
    return this.worker.call<T>(op, payload);
  }

  private sendDrops(): void {
    if (this.drops.size === 0 || !this.worker.running) {
      return;
    }
    const drops = [...this.drops.values()];
    this.drops.clear();
    this.worker.post('addDrops', { drops });
  }

  private onWorkerMessage(msg: { type: string; [key: string]: unknown }): void {
    if (msg.type !== 'committed') {
      return;
    }
    const m = msg as unknown as {
      kind: LogKind;
      rows: number;
      bytes: number;
      failed: number;
      ms: number;
    };
    this.inFlightRows[m.kind] -= m.rows;
    this.inFlightBytes -= m.bytes;
    this.lastCommitAt = Date.now();
    this.window.stored[m.kind] += m.rows - m.failed;
    this.window.slowestMs = Math.max(this.window.slowestMs, m.ms);
    if (m.failed) {
      this.totals.dropped += m.failed;
    }
  }

  private onWorkerCrash(): void {
    const lost = this.inFlightTotal();
    this.logger.error(
      `Log worker crashed; ${lost} log row(s) not yet written are lost`,
    );
    this.totals.dropped += lost;
    for (const k of LOG_KINDS) {
      this.inFlightRows[k] = 0;
    }
    this.inFlightBytes = 0;
  }

  private inFlightTotal(): number {
    return LOG_KINDS.reduce((n, k) => n + this.inFlightRows[k], 0);
  }

  /** One line per 10 s while logs are arriving, instead of one per record */
  private logStats(): void {
    const stored = LOG_KINDS.filter((k) => this.window.stored[k] > 0);
    if (stored.length === 0 && this.window.refused === 0) {
      return;
    }
    this.logger.log(
      `Stored ${stored.map((k) => `${this.window.stored[k]} ${k}`).join(', ') || 'no'} log(s) in 10 s; ` +
        `slowest batch ${Math.round(this.window.slowestMs)} ms; ${this.inFlightTotal()} waiting; ` +
        `${this.window.refused} refused (429)`,
    );
    for (const k of LOG_KINDS) {
      this.window.stored[k] = 0;
    }
    this.window.refused = 0;
    this.window.slowestMs = 0;
  }
}
