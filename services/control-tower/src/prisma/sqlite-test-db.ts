import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from './prisma.service';

/**
 * For specs: a PrismaService on a new SQLite file in the OS temp dir, with
 * the real migrations applied. Never the user's ~/.dokkimi/dokkimi.db.
 */
export async function openSqliteTestDb(): Promise<{
  prisma: PrismaService;
  close: () => Promise<void>;
}> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-ct-spec-'));
  const url = `file:${path.join(dir, 'test.db')}`;
  execFileSync(
    process.execPath,
    [
      require.resolve('prisma/build/index.js'),
      'migrate',
      'deploy',
      `--config=${path.resolve(__dirname, '../../../../shared/prisma/prisma.config.ts')}`,
    ],
    { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' },
  );
  const prisma = new PrismaService({ get: () => url } as any);
  await prisma.client.$connect();
  return {
    prisma,
    close: async () => {
      await prisma.client.$disconnect();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
