import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaClient } from '@prisma/client';
import { WorkerClient } from '../workers/worker-client';

export interface RunStateWorkerData {
  databaseUrl: string;
}

export interface StartRunArgs {
  instanceId: string;
  itemNames: string[];
  runId: string;
  /** Also set the run RUNNING */
  startRun: boolean;
}

// Model methods Control Tower calls; each is forwarded to the worker as is
const METHODS = [
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'create',
  'createMany',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
  'count',
] as const;

/**
 * Control Tower's database access, with the same model API as Prisma
 * (`prisma.run.update(...)`), but every call runs in the run-state worker
 * (run-state.worker.ts): the SQLite driver blocks the thread it runs on, and
 * the main thread must keep answering health checks, sidecars and the CLI.
 *
 * Arguments and results cross threads by structured clone: Dates, JSON and
 * plain objects survive; errors keep their message, Prisma `code` and `meta`
 * but not their class. Multi-statement transactions and raw SQL are named
 * operations of the worker instead.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly worker: WorkerClient;

  readonly namespaceInstance: PrismaClient['namespaceInstance'];
  readonly instanceItem: PrismaClient['instanceItem'];
  readonly httpLog: PrismaClient['httpLog'];
  readonly consoleLog: PrismaClient['consoleLog'];
  readonly databaseLog: PrismaClient['databaseLog'];
  readonly messageLog: PrismaClient['messageLog'];
  readonly testExecutionLog: PrismaClient['testExecutionLog'];
  readonly assertionResult: PrismaClient['assertionResult'];
  readonly artifact: PrismaClient['artifact'];
  readonly run: PrismaClient['run'];

  constructor(configService: ConfigService) {
    const databaseUrl = configService.get<string>('DATABASE_URL');
    if (!databaseUrl) {
      throw new Error(
        'DATABASE_URL is not set. Make sure it is configured in ConfigModule.',
      );
    }
    this.worker = new WorkerClient('RunStateWorker', {
      dir: __dirname,
      entry: 'run-state.worker',
      workerData: { databaseUrl } satisfies RunStateWorkerData,
    });
    this.namespaceInstance = this.model('namespaceInstance');
    this.instanceItem = this.model('instanceItem');
    this.httpLog = this.model('httpLog');
    this.consoleLog = this.model('consoleLog');
    this.databaseLog = this.model('databaseLog');
    this.messageLog = this.model('messageLog');
    this.testExecutionLog = this.model('testExecutionLog');
    this.assertionResult = this.model('assertionResult');
    this.artifact = this.model('artifact');
    this.run = this.model('run');
  }

  /** Connects, checks the schema, and fails startup with the reason if either fails */
  async onModuleInit() {
    await this.worker.start();
  }

  async onModuleDestroy() {
    await this.worker.stop();
  }

  /** A trivial query: the database answers */
  ping(): Promise<void> {
    return this.worker.call('ping');
  }

  vacuum(): Promise<void> {
    return this.worker.call('vacuum');
  }

  /** Creates the instance's items and (if `startRun`) sets the run RUNNING, in one transaction */
  createInstanceItemsAndStartRun(args: StartRunArgs): Promise<void> {
    return this.worker.call('createInstanceItemsAndStartRun', args);
  }

  private model<T>(model: string): T {
    const forwarded: Record<string, (args?: unknown) => Promise<unknown>> = {};
    for (const method of METHODS) {
      forwarded[method] = (args) =>
        this.worker.call('model', { model, method, args });
    }
    return forwarded as T;
  }
}
