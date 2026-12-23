/**
 * Worker-thread side of a `WorkerClient`: answers its calls with `handlers`
 * and forwards log lines to the main thread, which owns Control Tower's
 * logger. Imported only by worker entry files.
 */
import { parentPort } from 'node:worker_threads';
import type {
  WorkerReply,
  WorkerRequest,
  SerializedError,
} from './worker-client';

export type Handlers = Record<string, (payload: any) => unknown>;

const port = parentPort!;

export function log(level: 'log' | 'warn' | 'error', message: string): void {
  port.postMessage({ type: 'log', level, message });
}

export function serialize(err: unknown): SerializedError {
  if (err instanceof Error) {
    const e = err as Error & { code?: unknown; meta?: unknown };
    return {
      name: e.name,
      message: e.message,
      stack: e.stack,
      code: typeof e.code === 'string' ? e.code : undefined,
      meta: e.meta,
    };
  }
  return { name: 'Error', message: String(err) };
}

/**
 * Runs `init`, reports ready (or the error, then exits), then answers calls.
 * A `close` request runs `onClose` and ends the thread.
 */
export function serve(
  init: () => Promise<Handlers>,
  onClose: () => Promise<void>,
): void {
  init().then(
    (handlers) => {
      port.on('message', (req: WorkerRequest) => {
        if (req.op === 'close') {
          void onClose()
            .catch((err) => log('warn', `closing: ${serialize(err).message}`))
            .finally(() => {
              reply({ id: req.id, result: null });
              port.close();
            });
          return;
        }
        const handler = handlers[req.op];
        if (!handler) {
          reply({
            id: req.id,
            error: serialize(new Error(`unknown op ${req.op}`)),
          });
          return;
        }
        Promise.resolve()
          .then(() => handler(req.payload))
          .then(
            (result) => reply({ id: req.id, result }),
            (err) => reply({ id: req.id, error: serialize(err) }),
          );
      });
      port.postMessage({ type: 'ready' });
    },
    (err) => {
      port.postMessage({ type: 'fatal', error: serialize(err) });
      port.close();
    },
  );
}

/** Id 0 is a one-way message: nothing waits for a reply, so errors are logged */
function reply(msg: WorkerReply): void {
  if (msg.id !== 0) {
    port.postMessage({ type: 'reply', ...msg });
  } else if (msg.error) {
    log('error', msg.error.message);
  }
}
