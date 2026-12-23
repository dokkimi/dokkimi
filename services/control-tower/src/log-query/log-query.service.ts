import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LogStoreService } from '../log-store/log-store.service';

@Injectable()
export class LogQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logStore: LogStoreService,
  ) {}

  /**
   * Gets HTTP logs, optionally filtered by instanceId
   */
  async getHttpLogs(
    instanceId?: string,
    limit: number = 100,
    offset: number = 0,
  ) {
    const { logs, total } = await this.logStore.query('http', {
      instanceId: instanceId || undefined,
      orderBy: 'requestSentAt',
      order: 'desc',
      limit,
      offset,
    });

    // Calculate duration for each log
    const logsWithDuration = logs.map((log) => ({
      ...log,
      duration:
        log.requestSentAt && log.responseReceivedAt
          ? new Date(log.responseReceivedAt).getTime() -
            new Date(log.requestSentAt).getTime()
          : null,
    }));

    return {
      logs: logsWithDuration,
      total,
      limit,
      offset,
    };
  }

  /**
   * Gets console logs, optionally filtered by instanceId and instanceItemId
   */
  async getConsoleLogs(
    instanceId?: string,
    instanceItemId?: string,
    limit: number = 100,
    offset: number = 0,
  ) {
    const { logs, total } = await this.logStore.query('console', {
      instanceId: instanceId || undefined,
      instanceItemId: instanceItemId || undefined,
      order: 'desc',
      limit,
      offset,
    });

    return {
      logs,
      total,
      limit,
      offset,
    };
  }

  /**
   * Gets database logs, optionally filtered by instanceId
   */
  async getDatabaseLogs(
    instanceId?: string,
    limit: number = 500,
    offset: number = 0,
  ) {
    const { logs, total } = await this.logStore.query('database', {
      instanceId: instanceId || undefined,
      order: 'desc',
      limit,
      offset,
    });

    return {
      logs,
      total,
      limit,
      offset,
    };
  }

  /**
   * Gets test execution logs, optionally filtered by instanceId
   */
  async getTestExecutionLogs(
    instanceId?: string,
    limit: number = 1000,
    offset: number = 0,
  ) {
    const { logs, total } = await this.logStore.query('test-execution', {
      instanceId: instanceId || undefined,
      order: 'asc', // chronological, for the execution timeline
      limit,
      offset,
    });

    return {
      logs,
      total,
      limit,
      offset,
    };
  }

  /**
   * Gets message logs (broker produce/consume), optionally filtered by instanceId
   */
  async getMessageLogs(
    instanceId?: string,
    limit: number = 500,
    offset: number = 0,
  ) {
    const { logs, total } = await this.logStore.query('message', {
      instanceId: instanceId || undefined,
      order: 'desc',
      limit,
      offset,
    });

    return {
      logs,
      total,
      limit,
      offset,
    };
  }

  /**
   * Gets assertion results for a specific instance
   */
  async getAssertionResults(instanceId: string) {
    return this.prisma.assertionResult.findMany({
      where: { instanceId },
      orderBy: { timestamp: 'asc' },
    });
  }
}
