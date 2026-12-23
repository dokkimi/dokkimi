/**
 * Run-state worker: owns the Prisma client for dokkimi.db (or Postgres) and
 * runs the calls `PrismaService` forwards to it. The SQLite driver executes
 * statements synchronously, so on the main thread every query and commit
 * froze Control Tower until the disk answered; here it delays only this thread.
 */
import { workerData } from 'node:worker_threads';
import { Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaLibSql } from '@prisma/adapter-libsql';
import { PrismaPg } from '@prisma/adapter-pg';
import { log, serve } from '../workers/worker-host';
import type { RunStateWorkerData, StartRunArgs } from './prisma.service';

const { databaseUrl } = workerData as RunStateWorkerData;
const sqlite = databaseUrl.startsWith('file:');
let prisma: PrismaClient;

function createClient(): PrismaClient {
  if (sqlite) {
    return new PrismaClient({
      adapter: new PrismaLibSql({ url: databaseUrl }),
    });
  }
  const pool = new Pool({ connectionString: databaseUrl });
  pool.on('error', (err: Error) => {
    log('warn', `pg pool background error: ${err.message}`);
  });
  return new PrismaClient({ adapter: new PrismaPg(pool) });
}

async function connectWithRetry(
  maxAttempts = 10,
  delayMs = 2000,
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await prisma.$connect();
      await prisma.$queryRawUnsafe('SELECT 1');
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        throw err;
      }
      log(
        'warn',
        `Database connection attempt ${attempt}/${maxAttempts} failed, retrying in ${delayMs}ms...`,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * Prisma creates `_prisma_migrations` on the first `migrate deploy`; without
 * it migrations never ran, which shows up later as a flurry of confusing
 * "table does not exist" errors. Say so clearly at startup instead.
 */
async function verifySchema(): Promise<void> {
  try {
    await prisma.$queryRawUnsafe('SELECT 1 FROM _prisma_migrations LIMIT 1');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // SQLite: "no such table", Postgres: "does not exist"
    if (/no such table|does not exist/i.test(msg)) {
      throw new Error(
        'Dokkimi database schema is not initialized — no migrations have been applied.\n' +
          '\n' +
          'To fix (desktop / SQLite):\n' +
          '  1. dokkimi shutdown\n' +
          '  2. rm ~/.dokkimi/dokkimi.db\n' +
          '  3. dokkimi run\n' +
          '\n' +
          'If that still fails, reinstall: npm install -g dokkimi',
        { cause: err },
      );
    }
    throw err;
  }
}

serve(
  async () => {
    prisma = createClient();
    await connectWithRetry();
    await verifySchema();
    if (sqlite) {
      // Not WAL: the CLI runs `prisma migrate deploy` before each command,
      // while this connection is open, and Prisma's migration engine can't
      // open a WAL database another connection holds ("database is locked").
      // Set explicitly: the mode persists in the file. (logs.db is WAL;
      // Prisma never opens it.)
      await prisma.$queryRawUnsafe('PRAGMA journal_mode=DELETE');
    }
    return {
      model: ({
        model,
        method,
        args,
      }: {
        model: string;
        method: string;
        args: unknown;
      }) => (prisma as any)[model][method](args),

      ping: () => prisma.$queryRawUnsafe('SELECT 1').then(() => null),

      vacuum: () => prisma.$executeRawUnsafe('VACUUM').then(() => null),

      // The one multi-statement transaction: an instance's items appear
      // together with the run going RUNNING, or not at all
      createInstanceItemsAndStartRun: ({
        instanceId,
        itemNames,
        runId,
        startRun,
      }: StartRunArgs) =>
        prisma
          .$transaction(async (tx) => {
            for (const itemDefinitionName of itemNames) {
              await tx.instanceItem.create({
                data: { instanceId, itemDefinitionName },
              });
            }
            if (startRun) {
              await tx.run.update({
                where: { id: runId },
                data: { status: 'RUNNING' },
              });
            }
          })
          .then(() => null),
    };
  },
  () => prisma.$disconnect(),
);
