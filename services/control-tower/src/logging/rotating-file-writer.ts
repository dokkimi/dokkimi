import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
// Lines waiting to be written beyond this are dropped (and counted)
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;

const writeAsync = promisify(fs.write);
const closeAsync = promisify(fs.close);
const renameAsync = promisify(fs.rename);
const openAsync = promisify(fs.open);

/**
 * Appends log lines to a file, rotating when the file exceeds a size limit.
 *
 * `write` only queues the line: the file is written asynchronously, off the
 * event loop. A synchronous write blocks the whole process whenever the disk
 * is busy, and Control Tower shares its disk with the Docker VM's databases.
 * `close` writes what is still queued, synchronously; it also runs on exit.
 *
 * Rotation strategy (keeps 1 backup):
 *   app.log  ->  app.log.1  (overwritten each rotation)
 *   app.log  ->  (new, empty)
 */
export class RotatingFileWriter {
  private fd: number;
  private bytesWritten: number;
  private readonly maxBytes: number;
  private readonly filePath: string;
  private readonly backupPath: string;
  private queue: Buffer[] = [];
  private queuedBytes = 0;
  private dropped = 0;
  private draining = false;
  private closed = false;

  constructor(filePath: string, maxBytes: number = DEFAULT_MAX_BYTES) {
    this.filePath = filePath;
    this.maxBytes = maxBytes;
    this.backupPath = filePath + '.1';

    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    // Append so we don't lose data if the service restarts quickly
    this.fd = fs.openSync(filePath, 'a');
    try {
      this.bytesWritten = fs.fstatSync(this.fd).size;
    } catch {
      this.bytesWritten = 0;
    }
  }

  write(line: string): void {
    if (this.closed) {
      return;
    }
    const buf = Buffer.from(line + '\n');
    if (this.queuedBytes + buf.length > MAX_QUEUED_BYTES) {
      this.dropped++;
      return;
    }
    this.queue.push(buf);
    this.queuedBytes += buf.length;
    if (!this.draining) {
      this.draining = true;
      setImmediate(() => void this.drain());
    }
  }

  /** Writes what is still queued, synchronously, and closes the file */
  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      this.noteDropped();
      while (this.queue.length) {
        const chunk = this.takeChunk();
        if (chunk) {
          fs.writeSync(this.fd, chunk);
          this.bytesWritten += chunk.length;
        } else {
          fs.closeSync(this.fd);
          try {
            fs.renameSync(this.filePath, this.backupPath);
          } catch {
            // Backup rename failed — just truncate
          }
          this.fd = fs.openSync(this.filePath, 'w');
          this.bytesWritten = 0;
        }
      }
    } catch {
      // Disk full etc.: drop rather than crash the service
    }
    try {
      fs.closeSync(this.fd);
    } catch {
      // ignore
    }
  }

  private async drain(): Promise<void> {
    while (this.queue.length && !this.closed) {
      this.noteDropped();
      const chunk = this.takeChunk();
      try {
        if (chunk) {
          await writeAsync(this.fd, chunk);
          this.bytesWritten += chunk.length;
        } else {
          await this.rotate();
        }
      } catch {
        // Disk full etc.: drop rather than crash the service
      }
    }
    this.draining = false;
  }

  /** The queued lines that fit before the size limit (always one into an empty file), or null to rotate */
  private takeChunk(): Buffer | null {
    let n = 0;
    let size = 0;
    while (
      n < this.queue.length &&
      (this.bytesWritten + size + this.queue[n].length <= this.maxBytes ||
        this.bytesWritten + size === 0)
    ) {
      size += this.queue[n].length;
      n++;
    }
    if (n === 0) {
      return null;
    }
    this.queuedBytes -= size;
    return Buffer.concat(this.queue.splice(0, n), size);
  }

  private noteDropped(): void {
    if (this.dropped) {
      const note = Buffer.from(
        `${new Date().toISOString()} [WARN] ${this.dropped} log line(s) dropped: the disk was too slow\n`,
      );
      this.dropped = 0;
      this.queue.unshift(note);
      this.queuedBytes += note.length;
    }
  }

  private async rotate(): Promise<void> {
    const old = this.fd;
    try {
      await closeAsync(old);
    } catch {
      // ignore
    }
    try {
      await renameAsync(this.filePath, this.backupPath);
    } catch {
      // Backup rename failed — just truncate
    }
    this.fd = await openAsync(this.filePath, 'w');
    this.bytesWritten = 0;
  }
}
