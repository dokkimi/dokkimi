import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { PrismaService } from '../prisma/prisma.service';
import { ReadinessStatus, RunStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { Concurrency, DOKKIMI_VERSION } from '@dokkimi/config';
import { HealthStatusDto } from './dto/health-status.dto';
import { LogStoreService } from '../log-store/log-store.service';

export interface HealthCheckResult {
  status: 'healthy' | 'unhealthy';
  message?: string;
  latency?: number;
  error?: string;
}

export interface HealthStatus {
  status: 'healthy' | 'unhealthy';
  service: string;
  timestamp: string;
  uptime: number;
  version: string;
  /** A run is pending or running: the CLI restarts an old version only when not */
  activeRun: boolean;
  /** What it runs with: the CLI restarts it, when idle, to apply a change */
  concurrency: Concurrency;
  /**
   * How long the main thread's event loop was held up, over the last 10 s
   * window: anything that blocks it delays every request Control Tower serves
   */
  eventLoop: { p99Ms: number; maxMs: number };
  /** Log storage; a backlog doesn't make Control Tower unhealthy */
  logStore: ReturnType<LogStoreService['status']>;
  checks: {
    database: HealthCheckResult;
    prisma: HealthCheckResult;
  };
}

const EVENT_LOOP_WINDOW_MS = 10_000;

@Injectable()
export class HealthService implements OnModuleDestroy {
  private readonly logger = new Logger(HealthService.name);
  private readonly startTime = Date.now();
  private readonly loopDelay = monitorEventLoopDelay({ resolution: 10 });
  private lastWindow = { p99Ms: 0, maxMs: 0 };
  private readonly windowTimer: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly logStore: LogStoreService,
  ) {
    this.loopDelay.enable();
    this.windowTimer = setInterval(() => {
      this.lastWindow = this.currentWindow();
      this.loopDelay.reset();
    }, EVENT_LOOP_WINDOW_MS).unref();
  }

  onModuleDestroy() {
    clearInterval(this.windowTimer);
    this.loopDelay.disable();
  }

  private currentWindow() {
    const ms = (ns: number) => Math.round(ns / 1e6);
    return this.loopDelay.count
      ? {
          p99Ms: ms(this.loopDelay.percentile(99)),
          maxMs: ms(this.loopDelay.max),
        }
      : { p99Ms: 0, maxMs: 0 };
  }

  async getHealthStatus(): Promise<HealthStatus> {
    const [database, { result: prisma, activeRun }] = await Promise.all([
      this.checkDatabase(),
      this.checkPrisma(),
    ]);

    const current = this.currentWindow();
    const allHealthy =
      database.status === 'healthy' && prisma.status === 'healthy';

    return {
      status: allHealthy ? 'healthy' : 'unhealthy',
      service: 'control-tower',
      timestamp: new Date().toISOString(),
      uptime: Math.floor((Date.now() - this.startTime) / 1000),
      version: DOKKIMI_VERSION,
      activeRun,
      // The worse of the last full window and the current one
      eventLoop: {
        p99Ms: Math.max(this.lastWindow.p99Ms, current.p99Ms),
        maxMs: Math.max(this.lastWindow.maxMs, current.maxMs),
      },
      logStore: this.logStore.status(),
      concurrency: {
        maxConcurrentTests: this.config.get<number>(
          'MAX_CONCURRENT_NAMESPACES',
        )!,
        maxBootingTests: this.config.get<number>('MAX_BOOTING_NAMESPACES')!,
      },
      checks: {
        database,
        prisma,
      },
    };
  }

  private async checkDatabase(): Promise<HealthCheckResult> {
    const startTime = Date.now();
    try {
      await this.prisma.ping();
      const latency = Date.now() - startTime;

      return {
        status: 'healthy',
        message: 'Database connection successful',
        latency,
      };
    } catch (error) {
      const latency = Date.now() - startTime;
      this.logger.error(
        'Database health check failed',
        error instanceof Error ? error.stack : String(error),
      );
      return {
        status: 'unhealthy',
        message: 'Database connection failed',
        latency,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  private async checkPrisma(): Promise<{
    result: HealthCheckResult;
    activeRun: boolean;
  }> {
    const startTime = Date.now();
    try {
      const active = await this.prisma.run.findFirst({
        where: { status: { in: [RunStatus.PENDING, RunStatus.RUNNING] } },
        select: { id: true },
      });
      const latency = Date.now() - startTime;

      return {
        result: {
          status: 'healthy',
          message: 'Prisma client connection successful',
          latency,
        },
        activeRun: active !== null,
      };
    } catch (error) {
      const latency = Date.now() - startTime;
      this.logger.error(
        'Prisma health check failed',
        error instanceof Error ? error.stack : String(error),
      );
      return {
        result: {
          status: 'unhealthy',
          message: 'Prisma client connection failed',
          latency,
          error: error instanceof Error ? error.message : 'Unknown error',
        },
        activeRun: false,
      };
    }
  }

  async updateReadinessStatus(dto: HealthStatusDto): Promise<void> {
    try {
      const instanceItem = await this.prisma.instanceItem.findFirst({
        where: {
          id: dto.instanceItemId,
          instanceId: dto.instanceId,
        },
      });

      if (!instanceItem) {
        this.logger.warn(
          `Instance item ID ${dto.instanceItemId} not found in instance ${dto.instanceId} (item name: ${dto.instanceItemName})`,
        );
        throw new BadRequestException(
          `Instance item ID ${dto.instanceItemId} not found in instance ${dto.instanceId}`,
        );
      }

      const timestamp = new Date(dto.timestamp);
      const readinessStatus: ReadinessStatus = dto.ready
        ? ReadinessStatus.READY
        : ReadinessStatus.NOT_READY;

      await this.prisma.instanceItem.update({
        where: { id: instanceItem.id },
        data: {
          readinessStatus,
          readinessLastChecked: timestamp,
        },
      });

      this.logger.log(
        `Updated readiness status for instance item '${dto.instanceItemName}' (${dto.instanceItemId}) in instance ${dto.instanceId}: ${readinessStatus}`,
      );
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to update readiness status for instance item '${dto.instanceItemName}' (${dto.instanceItemId}) in instance ${dto.instanceId}: ${errorMessage}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new BadRequestException(
        `Failed to update readiness status: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }
}
