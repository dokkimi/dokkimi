/**
 * Turns received log records into log-store rows (see `ColumnType` in
 * log-tables.ts). Runs on the main thread: JSON is serialized here, so the
 * worker receives strings, which are cheap to copy across threads.
 */
import { HttpLogMessage, ConsoleLogMessage } from '../types/messages';
import { DatabaseLogMessageDto } from '../log-processing/dto/database-log-message.dto';
import { MessageLogMessageDto } from '../log-processing/dto/message-log-message.dto';
import { TestExecutionLogMessageDto } from '../log-processing/dto/test-execution-log-message.dto';
import type { LogRow } from './log-tables';

const json = (v: unknown): string | null =>
  v === undefined || v === null ? null : JSON.stringify(v);

/** Milliseconds; an absent or unreadable time is now */
const ms = (v: string | Date | undefined | null): number => {
  const t = v ? new Date(v).getTime() : NaN;
  return Number.isNaN(t) ? Date.now() : t;
};

const msOrNull = (v: string | undefined | null): number | null =>
  v ? ms(v) : null;

export function httpRow(m: HttpLogMessage): LogRow {
  return {
    logId: m.logId ?? null,
    instanceId: m.instanceId,
    instanceItemId: m.instanceItemId ?? null,
    method: m.method,
    url: m.url,
    statusCode: m.statusCode ?? null,
    requestBody: json(m.requestBody),
    responseBody: json(m.responseBody),
    requestHeaders: json(m.requestHeaders),
    responseHeaders: json(m.responseHeaders),
    origin: m.origin ?? null,
    target: m.target ?? null,
    targetId: m.targetId ?? null,
    isMocked: m.isMocked ?? null,
    requestSentAt: msOrNull(m.requestSentAt),
    responseReceivedAt: msOrNull(m.responseReceivedAt),
    timestamp: ms(m.timestamp),
  };
}

export function consoleRow(m: ConsoleLogMessage): LogRow {
  return {
    instanceId: m.instanceId,
    instanceItemId: m.instanceItemId ?? null,
    level: m.level,
    message: m.message,
    timestamp: ms(m.timestamp),
  };
}

export function databaseRow(m: DatabaseLogMessageDto): LogRow {
  // postgres -> postgresql, mariadb -> mysql
  let databaseType = m.databaseType.toLowerCase();
  if (databaseType === 'postgres') {
    databaseType = 'postgresql';
  } else if (databaseType === 'mariadb') {
    databaseType = 'mysql';
  }
  return {
    logId: m.logId ?? null,
    instanceId: m.instanceId,
    instanceItemId: m.instanceItemId ?? null,
    databaseType,
    databaseName: m.databaseName,
    query: m.query,
    params: json(m.params),
    success: m.success,
    data: json(m.data),
    rowsAffected: m.rowsAffected ?? null,
    error: m.error ?? null,
    duration: m.duration ?? null,
    timestamp: ms(m.timestamp),
  };
}

export function messageRow(m: MessageLogMessageDto): LogRow {
  return {
    logId: m.logId ?? null,
    instanceId: m.instanceId,
    instanceItemId: m.instanceItemId ?? null,
    brokerType: m.brokerType,
    brokerName: m.brokerName,
    operation: m.operation,
    body: json(m.body),
    contentType: m.contentType ?? null,
    metadata: json(m.metadata),
    timestamp: ms(m.timestamp),
  };
}

export function testExecutionRow(
  m: Pick<TestExecutionLogMessageDto, 'instanceId' | 'eventType' | 'message'> &
    Partial<TestExecutionLogMessageDto>,
): LogRow {
  return {
    instanceId: m.instanceId,
    eventType: m.eventType,
    message: m.message,
    stepIndex: m.stepIndex ?? null,
    subActionIndex: m.subActionIndex ?? null,
    subStepIndex: m.subStepIndex ?? null,
    actionType: m.actionType ?? null,
    selector: m.selector ?? null,
    duration: m.duration ?? null,
    error: m.error ?? null,
    errorType: m.errorType ?? null,
    variables: json(m.variables ?? {}),
    timestamp: ms(m.timestamp),
  };
}
