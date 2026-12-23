/**
 * The log worker's SQL: inserts, reads and deletes on the five log tables.
 * One implementation for both databases; `Db` hides the few differences
 * (placeholders, value types, transactions). Runs only in the log worker.
 */
import { randomUUID } from 'node:crypto';
import {
  ColumnType,
  LOG_KINDS,
  LogKind,
  LogRow,
  SQLITE_MIGRATIONS,
  StoredLogRow,
  TABLES,
} from './log-tables';

export interface LogFilter {
  instanceId?: string;
  instanceItemId?: string;
  eventTypes?: string[];
  stepIndex?: number;
  /** `timestamp` >= from (ms) */
  from?: number;
  /** `timestamp` < to (ms) */
  to?: number;
}

export interface LogQuery extends LogFilter {
  orderBy?: 'timestamp' | 'requestSentAt';
  order?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface DropCount {
  instanceId: string;
  kind: LogKind;
  count: number;
}

/** A database connection, as the writer needs it */
export interface Db {
  /** The placeholder for the i-th (1-based) parameter */
  param(i: number): string;
  toDb(type: ColumnType, v: unknown): unknown;
  fromDb(type: ColumnType, v: unknown): unknown;
  /** Runs a statement; resolves with the number of rows changed */
  run(sql: string, params: unknown[]): Promise<number>;
  all(sql: string, params: unknown[]): Promise<Record<string, unknown>[]>;
  /** Inserts rows (values in column order) inside the current transaction */
  insertRows(
    table: string,
    columns: string[],
    rows: unknown[][],
    ignoreDuplicates: boolean,
  ): Promise<void>;
  transaction(fn: () => Promise<void>): Promise<void>;
  /** Gives some free pages back to the file system; false when none are left */
  reclaimStep(): Promise<boolean>;
  close(): Promise<void>;
}

/** Instance ids go into an IN list in groups of at most this many */
export const ID_GROUP = 500;

export class LogWriter {
  constructor(private readonly db: Db) {}

  /** Stores `rows` in one transaction; a duplicate of a stored HTTP, DB or message log is skipped */
  async insert(kind: LogKind, rows: LogRow[]): Promise<void> {
    const table = TABLES[kind];
    const columns = Object.keys(table.columns);
    const values = rows.map((row) =>
      columns.map((c) =>
        c === 'id'
          ? randomUUID()
          : this.db.toDb(table.columns[c], row[c] ?? null),
      ),
    );
    await this.db.transaction(() =>
      this.db.insertRows(table.name, columns, values, table.dedup),
    );
  }

  async find(kind: LogKind, q: LogQuery): Promise<StoredLogRow[]> {
    const table = TABLES[kind];
    const params: unknown[] = [];
    const where = this.where(q, params);
    const order = `"${q.orderBy ?? 'timestamp'}" ${q.order === 'desc' ? 'DESC' : 'ASC'}`;
    let sql = `SELECT * FROM ${table.name}${where} ORDER BY ${order}`;
    if (q.limit !== undefined) {
      params.push(q.limit, q.offset ?? 0);
      sql += ` LIMIT ${this.db.param(params.length - 1)} OFFSET ${this.db.param(params.length)}`;
    }
    const rows = await this.db.all(sql, params);
    return rows.map((r) => {
      const out: StoredLogRow = {};
      for (const [c, type] of Object.entries(table.columns)) {
        out[c] = this.db.fromDb(type, r[c] ?? null);
      }
      return out;
    });
  }

  async count(kind: LogKind, filter: LogFilter): Promise<number> {
    const params: unknown[] = [];
    const where = this.where(filter, params);
    const [row] = await this.db.all(
      `SELECT COUNT(*) AS n FROM ${TABLES[kind].name}${where}`,
      params,
    );
    return Number(row.n);
  }

  /** Deletes up to `limit` rows of the instances (at most ID_GROUP); resolves with how many it deleted */
  async deleteChunk(
    kind: LogKind,
    instanceIds: string[],
    limit: number,
  ): Promise<number> {
    const t = TABLES[kind].name;
    const params: unknown[] = [...instanceIds, limit];
    const ids = instanceIds.map((_, i) => this.db.param(i + 1)).join(', ');
    return this.db.run(
      `DELETE FROM ${t} WHERE id IN (SELECT id FROM ${t} WHERE "instanceId" IN (${ids}) LIMIT ${this.db.param(params.length)})`,
      params,
    );
  }

  async deleteDrops(instanceIds: string[]): Promise<void> {
    for (let i = 0; i < instanceIds.length; i += ID_GROUP) {
      const group = instanceIds.slice(i, i + ID_GROUP);
      await this.db.run(
        `DELETE FROM log_drops WHERE "instanceId" IN (${group.map((_, j) => this.db.param(j + 1)).join(', ')})`,
        group,
      );
    }
  }

  /** Every instance that has stored logs or drop counts */
  async instanceIds(): Promise<string[]> {
    const ids = new Set<string>();
    for (const t of [...LOG_KINDS.map((k) => TABLES[k].name), 'log_drops']) {
      for (const r of await this.db.all(
        `SELECT DISTINCT "instanceId" AS id FROM ${t}`,
        [],
      )) {
        if (typeof r.id === 'string') {
          ids.add(r.id);
        }
      }
    }
    return [...ids];
  }

  async addDrops(drops: DropCount[]): Promise<void> {
    if (drops.length === 0) {
      return;
    }
    await this.db.transaction(async () => {
      for (const d of drops) {
        await this.db.run(
          `INSERT INTO log_drops ("instanceId", kind, count) VALUES (${this.db.param(1)}, ${this.db.param(2)}, ${this.db.param(3)})
           ON CONFLICT ("instanceId", kind) DO UPDATE SET count = log_drops.count + excluded.count`,
          [d.instanceId, d.kind, d.count],
        );
      }
    });
  }

  async drops(instanceId: string): Promise<Partial<Record<LogKind, number>>> {
    const rows = await this.db.all(
      `SELECT kind, count FROM log_drops WHERE "instanceId" = ${this.db.param(1)}`,
      [instanceId],
    );
    return Object.fromEntries(rows.map((r) => [r.kind, Number(r.count)]));
  }

  private where(f: LogFilter, params: unknown[]): string {
    const clauses: string[] = [];
    const add = (sql: (p: string) => string, value: unknown) => {
      params.push(value);
      clauses.push(sql(this.db.param(params.length)));
    };
    if (f.instanceId !== undefined) {
      add((p) => `"instanceId" = ${p}`, f.instanceId);
    }
    if (f.instanceItemId !== undefined) {
      add((p) => `"instanceItemId" = ${p}`, f.instanceItemId);
    }
    if (f.stepIndex !== undefined) {
      add((p) => `"stepIndex" = ${p}`, f.stepIndex);
    }
    if (f.eventTypes) {
      const ps = f.eventTypes.map((t) => {
        params.push(t);
        return this.db.param(params.length);
      });
      clauses.push(ps.length ? `"eventType" IN (${ps.join(', ')})` : 'FALSE');
    }
    if (f.from !== undefined) {
      add((p) => `"timestamp" >= ${p}`, this.db.toDb('date', f.from));
    }
    if (f.to !== undefined) {
      add((p) => `"timestamp" < ${p}`, this.db.toDb('date', f.to));
    }
    return clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
  }
}

/** logs.db: WAL, synchronous=NORMAL, its schema migrated to the latest version */
export function openSqlite(file: string): Db {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Database = require('libsql');
  const db = new Database(file);
  // Only takes effect on a new file, before the first table: lets deletes
  // give space back to the file system a little at a time
  db.exec('PRAGMA auto_vacuum=INCREMENTAL');
  db.exec('PRAGMA journal_mode=WAL');
  // A commit survives a Control Tower crash; an OS crash can lose the last few
  db.exec('PRAGMA synchronous=NORMAL');
  db.exec('PRAGMA busy_timeout=5000');
  const version = db.prepare('PRAGMA user_version').get()
    .user_version as number;
  for (let v = version; v < SQLITE_MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      for (const sql of SQLITE_MIGRATIONS[v]) {
        db.exec(sql);
      }
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const statements = new Map<string, any>();
  const prepare = (sql: string) => {
    let s = statements.get(sql);
    if (!s) {
      s = db.prepare(sql);
      statements.set(sql, s);
    }
    return s;
  };

  return {
    param: () => '?',
    toDb: (type, v) => (type === 'bool' && v !== null ? (v ? 1 : 0) : v),
    fromDb: (type, v) => {
      if (v === null) {
        return null;
      }
      if (type === 'bool') {
        return v === 1;
      }
      if (type === 'date') {
        return new Date(v as number);
      }
      if (type === 'json') {
        return JSON.parse(v as string);
      }
      return v;
    },
    run: async (sql, params) => prepare(sql).run(...params).changes as number,
    all: async (sql, params) => prepare(sql).all(...params),
    insertRows: async (table, columns, rows, ignoreDuplicates) => {
      const insert = prepare(
        `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})${ignoreDuplicates ? ' ON CONFLICT DO NOTHING' : ''}`,
      );
      for (const values of rows) {
        insert.run(...values);
      }
    },
    transaction: async (fn) => {
      db.exec('BEGIN');
      try {
        await fn();
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    reclaimStep: async () => {
      db.exec('PRAGMA incremental_vacuum(1000)');
      return (
        (db.prepare('PRAGMA freelist_count').get().freelist_count as number) > 0
      );
    },
    close: async () => db.close(),
  };
}

/** The log tables of Control Tower's Postgres database (its self-tests) */
export function openPostgres(url: string): Db {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pg = require('pg');
  // `timestamp without time zone` holds UTC (as Prisma writes it): read it as UTC
  pg.types.setTypeParser(
    1114,
    (s: string) => new Date(`${s.replace(' ', 'T')}Z`),
  );
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  pool.on('error', () => {
    // An idle client's connection dropped; the next query opens another
  });
  let tx: any = null;
  const client = () => tx ?? pool;

  return {
    param: (i) => `$${i}`,
    toDb: (type, v) =>
      type === 'date' && v !== null ? new Date(v as number).toISOString() : v,
    // pg returns Dates (the parser above), parsed JSON and booleans
    fromDb: (_type, v) => v,
    run: async (sql, params) =>
      (await client().query(sql, params)).rowCount ?? 0,
    all: async (sql, params) => (await client().query(sql, params)).rows,
    insertRows: async (table, columns, rows, ignoreDuplicates) => {
      // Postgres takes at most 65,535 parameters per statement
      const per = Math.floor(60_000 / columns.length);
      for (let i = 0; i < rows.length; i += per) {
        const group = rows.slice(i, i + per);
        const values = group
          .map(
            (_, r) =>
              `(${columns.map((_c, c) => `$${r * columns.length + c + 1}`).join(', ')})`,
          )
          .join(', ');
        await client().query(
          `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES ${values}${ignoreDuplicates ? ' ON CONFLICT DO NOTHING' : ''}`,
          group.flat(),
        );
      }
    },
    transaction: async (fn) => {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        tx = c;
        await fn();
        await c.query('COMMIT');
      } catch (err) {
        await c.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        tx = null;
        c.release();
      }
    },
    reclaimStep: async () => false,
    close: () => pool.end(),
  };
}
