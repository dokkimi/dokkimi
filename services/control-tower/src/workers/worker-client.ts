/**
 * Main-thread side of a worker thread that owns a database. Control Tower's
 * main thread never runs a database statement: it posts requests here and
 * awaits the replies, so a slow disk delays only the worker.
 */
import { Logger } from '@nestjs/common';
import { Worker } from 'node:worker_threads';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface WorkerRequest {
  /** 0 for a one-way message */
  id: number;
  op: string;
  payload?: unknown;
}

export interface SerializedError {
  name: string;
  message: string;
  stack?: string;
  code?: string;
  meta?: unknown;
}

export interface WorkerReply {
  id: number;
  result?: unknown;
  error?: SerializedError;
}

type FromWorker =
  | ({ type: 'reply' } & WorkerReply)
  | { type: 'ready' }
  | { type: 'fatal'; error: SerializedError }
  | { type: 'log'; level: 'log' | 'warn' | 'error'; message: string }
  | { type: string; [key: string]: unknown };

/** An Error with the worker's name, message, Prisma `code` and `meta` */
export function deserialize(e: SerializedError): Error {
  const err = new Error(e.message) as Error & { code?: string; meta?: unknown };
  err.name = e.name;
  if (e.stack) {
    err.stack = e.stack;
  }
  if (e.code !== undefined) {
    err.code = e.code;
  }
  if (e.meta !== undefined) {
    err.meta = e.meta;
  }
  return err;
}

export interface WorkerClientOptions {
  /** Directory and base name of the entry file: `.js` when built, `.ts` in tests */
  dir: string;
  entry: string;
  workerData: unknown;
  /** Messages other than replies (e.g. the log worker's commit reports) */
  onMessage?: (msg: { type: string; [key: string]: unknown }) => void;
  /** The thread died without being asked to stop; it is restarted after this */
  onCrash?: () => void;
}

export class WorkerClient {
  private readonly logger: Logger;
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private stopping = false;

  constructor(
    private readonly name: string,
    private readonly options: WorkerClientOptions,
  ) {
    this.logger = new Logger(name);
  }

  /** Starts the thread and resolves once it is ready, or rejects with its startup error */
  start(): Promise<void> {
    const { file, execArgv } = entryFile(this.options.dir, this.options.entry);
    const worker = new Worker(file, {
      workerData: this.options.workerData,
      execArgv,
    });
    this.worker = worker;
    return new Promise<void>((resolve, reject) => {
      let ready = false;
      worker.on('message', (msg: FromWorker) => {
        if (msg.type === 'reply') {
          const reply = msg as WorkerReply;
          const p = this.pending.get(reply.id);
          if (p) {
            this.pending.delete(reply.id);
            if (reply.error) {
              p.reject(deserialize(reply.error));
            } else {
              p.resolve(reply.result);
            }
          }
        } else if (msg.type === 'ready') {
          ready = true;
          resolve();
        } else if (msg.type === 'fatal') {
          if (this.worker === worker) {
            this.worker = null;
          }
          reject(deserialize(msg.error as SerializedError));
          void worker.terminate();
        } else if (msg.type === 'log') {
          const m = msg as { level: 'log' | 'warn' | 'error'; message: string };
          this.logger[m.level](m.message);
        } else {
          this.options.onMessage?.(msg as { type: string });
        }
      });
      worker.on('error', (err) => {
        this.logger.error(`${this.name} worker error: ${err.stack ?? err}`);
        if (!ready) {
          reject(err);
        }
      });
      worker.on('exit', (code) => {
        if (this.worker === worker) {
          this.worker = null;
        }
        this.rejectPending(
          new Error(`${this.name} worker exited (code ${code})`),
        );
        if (!ready || this.stopping) {
          return;
        }
        this.logger.error(
          `${this.name} worker exited unexpectedly (code ${code}); restarting`,
        );
        this.options.onCrash?.();
        this.start().catch((err) =>
          this.logger.error(`${this.name} worker failed to restart: ${err}`),
        );
      });
    });
  }

  /** Runs `op` in the worker and resolves with its result */
  call<T>(op: string, payload?: unknown): Promise<T> {
    const worker = this.worker;
    if (!worker) {
      return Promise.reject(new Error(`${this.name} worker is not running`));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      worker.postMessage({ id, op, payload } satisfies WorkerRequest);
    });
  }

  /** Posts `op` without waiting for it; false when the worker isn't running */
  post(op: string, payload?: unknown): boolean {
    if (!this.worker) {
      return false;
    }
    this.worker.postMessage({ id: 0, op, payload } satisfies WorkerRequest);
    return true;
  }

  get running(): boolean {
    return this.worker !== null;
  }

  /** Lets the worker finish what it is doing and close its database, then ends it */
  async stop(timeoutMs = 10_000): Promise<void> {
    this.stopping = true;
    const worker = this.worker;
    if (!worker) {
      return;
    }
    const exited = new Promise<void>((r) => worker.once('exit', () => r()));
    const timer = new Promise<'timeout'>((r) =>
      setTimeout(() => r('timeout'), timeoutMs).unref(),
    );
    const closed = this.call('close').catch(() => undefined);
    if (
      (await Promise.race([closed.then(() => exited), timer])) === 'timeout'
    ) {
      this.logger.warn(
        `${this.name} worker didn't stop within ${timeoutMs} ms; terminating it`,
      );
      await worker.terminate();
    }
  }

  private rejectPending(err: Error): void {
    for (const p of this.pending.values()) {
      p.reject(err);
    }
    this.pending.clear();
  }
}

/**
 * The built `.js` entry, or in tests (run from src/ by ts-jest) the `.ts`
 * one, loaded through ts-node.
 */
function entryFile(
  dir: string,
  entry: string,
): { file: string; execArgv: string[] } {
  const js = path.join(dir, `${entry}.js`);
  if (fs.existsSync(js)) {
    return { file: js, execArgv: [] };
  }
  return {
    file: path.join(dir, `${entry}.ts`),
    execArgv: ['--require', 'ts-node/register/transpile-only'],
  };
}
