/**
 * The five log tables, shared by both databases the log worker writes to:
 * logs.db (SQLite, users) and Postgres (Control Tower's own self-tests).
 * Column names and meanings match the Prisma models they replace, so reads
 * return the same shapes as before.
 */

export type LogKind =
  | 'http'
  | 'console'
  | 'database'
  | 'message'
  | 'test-execution';

export const LOG_KINDS: LogKind[] = [
  'http',
  'console',
  'database',
  'message',
  'test-execution',
];

/**
 * How a value crosses threads and is stored:
 * - text, int: as is
 * - bool: boolean (SQLite stores 0/1)
 * - json: already-serialized JSON text, or null (parsed again on read)
 * - date: milliseconds since the epoch (a Date on read)
 */
export type ColumnType = 'text' | 'int' | 'bool' | 'json' | 'date';

export interface LogTable {
  name: string;
  columns: Record<string, ColumnType>;
  /** Sidecars retry delivery: a second copy (same logId and timestamp) is ignored */
  dedup: boolean;
}

/** A row as it crosses to the worker (see ColumnType); `id` is assigned there */
export type LogRow = Record<string, string | number | boolean | null>;

/** A row as reads return it: Dates, parsed JSON, booleans */
export type StoredLogRow = Record<string, unknown>;

export interface HttpLogRecord {
  id: string;
  logId: string | null;
  instanceId: string | null;
  instanceItemId: string | null;
  method: string;
  url: string;
  statusCode: number | null;
  requestBody: unknown;
  responseBody: unknown;
  requestHeaders: unknown;
  responseHeaders: unknown;
  origin: string | null;
  target: string | null;
  targetId: string | null;
  isMocked: boolean | null;
  requestSentAt: Date | null;
  responseReceivedAt: Date | null;
  timestamp: Date;
}

export interface ConsoleLogRecord {
  id: string;
  instanceId: string | null;
  instanceItemId: string | null;
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  message: string;
  timestamp: Date;
}

export interface DatabaseLogRecord {
  id: string;
  logId: string | null;
  instanceId: string | null;
  instanceItemId: string | null;
  databaseType: string;
  databaseName: string;
  query: string;
  params: unknown;
  success: boolean;
  data: unknown;
  rowsAffected: number | null;
  error: string | null;
  duration: number | null;
  timestamp: Date;
}

export interface MessageLogRecord {
  id: string;
  logId: string | null;
  instanceId: string | null;
  instanceItemId: string | null;
  brokerType: string;
  brokerName: string;
  operation: string;
  body: unknown;
  contentType: string | null;
  metadata: unknown;
  timestamp: Date;
}

export interface TestExecutionLogRecord {
  id: string;
  instanceId: string;
  eventType: string;
  message: string;
  stepIndex: number | null;
  subActionIndex: number | null;
  subStepIndex: number | null;
  actionType: string | null;
  selector: string | null;
  duration: number | null;
  error: string | null;
  errorType: string | null;
  variables: unknown;
  timestamp: Date;
}

/** What reads of each kind return */
export interface LogRecords {
  http: HttpLogRecord;
  console: ConsoleLogRecord;
  database: DatabaseLogRecord;
  message: MessageLogRecord;
  'test-execution': TestExecutionLogRecord;
}

export const TABLES: Record<LogKind, LogTable> = {
  http: {
    name: 'http_logs',
    dedup: true,
    columns: {
      id: 'text',
      logId: 'text',
      instanceId: 'text',
      instanceItemId: 'text',
      method: 'text',
      url: 'text',
      statusCode: 'int',
      requestBody: 'json',
      responseBody: 'json',
      requestHeaders: 'json',
      responseHeaders: 'json',
      origin: 'text',
      target: 'text',
      targetId: 'text',
      isMocked: 'bool',
      requestSentAt: 'date',
      responseReceivedAt: 'date',
      timestamp: 'date',
    },
  },
  console: {
    name: 'console_logs',
    dedup: false,
    columns: {
      id: 'text',
      instanceId: 'text',
      instanceItemId: 'text',
      level: 'text',
      message: 'text',
      timestamp: 'date',
    },
  },
  database: {
    name: 'database_logs',
    dedup: true,
    columns: {
      id: 'text',
      logId: 'text',
      instanceId: 'text',
      instanceItemId: 'text',
      databaseType: 'text',
      databaseName: 'text',
      query: 'text',
      params: 'json',
      success: 'bool',
      data: 'json',
      rowsAffected: 'int',
      error: 'text',
      duration: 'int',
      timestamp: 'date',
    },
  },
  message: {
    name: 'message_logs',
    dedup: true,
    columns: {
      id: 'text',
      logId: 'text',
      instanceId: 'text',
      instanceItemId: 'text',
      brokerType: 'text',
      brokerName: 'text',
      operation: 'text',
      body: 'json',
      contentType: 'text',
      metadata: 'json',
      timestamp: 'date',
    },
  },
  'test-execution': {
    name: 'test_execution_logs',
    dedup: false,
    columns: {
      id: 'text',
      instanceId: 'text',
      eventType: 'text',
      message: 'text',
      stepIndex: 'int',
      subActionIndex: 'int',
      subStepIndex: 'int',
      actionType: 'text',
      selector: 'text',
      duration: 'int',
      error: 'text',
      errorType: 'text',
      variables: 'json',
      timestamp: 'date',
    },
  },
};

/**
 * logs.db migrations, applied in order by the log worker at startup and
 * tracked in `PRAGMA user_version`. Append; never edit a released one.
 * Dates are INTEGER milliseconds, booleans 0/1, JSON TEXT.
 */
export const SQLITE_MIGRATIONS: string[][] = [
  [
    `CREATE TABLE http_logs (
      id TEXT PRIMARY KEY, "logId" TEXT, "instanceId" TEXT, "instanceItemId" TEXT,
      method TEXT NOT NULL, url TEXT NOT NULL, "statusCode" INTEGER,
      "requestBody" TEXT, "responseBody" TEXT, "requestHeaders" TEXT, "responseHeaders" TEXT,
      origin TEXT, target TEXT, "targetId" TEXT, "isMocked" INTEGER,
      "requestSentAt" INTEGER, "responseReceivedAt" INTEGER, timestamp INTEGER NOT NULL)`,
    `CREATE TABLE console_logs (
      id TEXT PRIMARY KEY, "instanceId" TEXT, "instanceItemId" TEXT,
      level TEXT NOT NULL, message TEXT NOT NULL, timestamp INTEGER NOT NULL)`,
    `CREATE TABLE database_logs (
      id TEXT PRIMARY KEY, "logId" TEXT, "instanceId" TEXT, "instanceItemId" TEXT,
      "databaseType" TEXT NOT NULL, "databaseName" TEXT NOT NULL, query TEXT NOT NULL,
      params TEXT, success INTEGER NOT NULL, data TEXT, "rowsAffected" INTEGER,
      error TEXT, duration INTEGER, timestamp INTEGER NOT NULL)`,
    `CREATE TABLE message_logs (
      id TEXT PRIMARY KEY, "logId" TEXT, "instanceId" TEXT, "instanceItemId" TEXT,
      "brokerType" TEXT NOT NULL, "brokerName" TEXT NOT NULL, operation TEXT NOT NULL,
      body TEXT, "contentType" TEXT, metadata TEXT, timestamp INTEGER NOT NULL)`,
    `CREATE TABLE test_execution_logs (
      id TEXT PRIMARY KEY, "instanceId" TEXT NOT NULL, "eventType" TEXT NOT NULL,
      message TEXT NOT NULL, "stepIndex" INTEGER, "subActionIndex" INTEGER,
      "subStepIndex" INTEGER, "actionType" TEXT, selector TEXT, duration INTEGER,
      error TEXT, "errorType" TEXT, variables TEXT NOT NULL DEFAULT '{}',
      timestamp INTEGER NOT NULL)`,
    `CREATE TABLE log_drops (
      "instanceId" TEXT NOT NULL, kind TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY ("instanceId", kind))`,
    'CREATE INDEX http_logs_instance_time ON http_logs ("instanceId", timestamp)',
    'CREATE INDEX http_logs_instance_sent ON http_logs ("instanceId", "requestSentAt")',
    'CREATE UNIQUE INDEX http_logs_dedup ON http_logs ("logId", timestamp)',
    'CREATE INDEX console_logs_instance_time ON console_logs ("instanceId", timestamp)',
    'CREATE INDEX database_logs_instance_time ON database_logs ("instanceId", timestamp)',
    'CREATE UNIQUE INDEX database_logs_dedup ON database_logs ("logId", timestamp)',
    'CREATE INDEX message_logs_instance_time ON message_logs ("instanceId", timestamp)',
    'CREATE UNIQUE INDEX message_logs_dedup ON message_logs ("logId", timestamp)',
    'CREATE INDEX test_execution_logs_instance_time ON test_execution_logs ("instanceId", timestamp)',
  ],
];

/** Roughly what a row costs in memory; the same on both threads, so in-flight counts agree */
export function rowBytes(row: LogRow): number {
  let n = 64;
  for (const v of Object.values(row)) {
    n += typeof v === 'string' ? v.length : 8;
  }
  return n;
}
