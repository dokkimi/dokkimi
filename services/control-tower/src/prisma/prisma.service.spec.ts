import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from './prisma.service';
import { openSqliteTestDb } from './sqlite-test-db';

// The forwarding layer against a real run-state worker on SQLite
describe('PrismaService', () => {
  let db: Awaited<ReturnType<typeof openSqliteTestDb>>;
  let prisma: PrismaService;

  beforeAll(async () => {
    db = await openSqliteTestDb();
    prisma = db.prisma;
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    await prisma.run.deleteMany();
  });

  it('throws if DATABASE_URL is not set', () => {
    expect(() => new PrismaService({ get: () => undefined } as any)).toThrow(
      'DATABASE_URL is not set',
    );
  });

  it('returns results with their Dates', async () => {
    const run = await prisma.run.create({
      data: {
        status: 'PENDING',
        instances: { create: [{ name: 'api-tests', status: 'PENDING' }] },
      },
      include: { instances: true },
    });

    const found = await prisma.run.findUnique({
      where: { id: run.id },
      include: { instances: true },
    });

    // (A Date from the worker isn't one of jest's sandbox Dates, so no toBeInstanceOf)
    expect(found?.createdAt.getTime()).toBe(run.createdAt.getTime());
    expect(found?.instances.map((i) => i.name)).toEqual(['api-tests']);
  });

  it("rejects with Prisma's error code", async () => {
    const run = await prisma.run.create({ data: { status: 'PENDING' } });

    await expect(
      prisma.run.create({ data: { id: run.id, status: 'PENDING' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await expect(
      prisma.run.findUniqueOrThrow({ where: { id: 'missing' } }),
    ).rejects.toMatchObject({ code: 'P2025' });
  });

  it("creates an instance's items and starts the run", async () => {
    const run = await prisma.run.create({
      data: {
        status: 'PENDING',
        instances: { create: [{ name: 'api-tests', status: 'PENDING' }] },
      },
      include: { instances: true },
    });
    const instanceId = run.instances[0].id;

    await prisma.createInstanceItemsAndStartRun({
      instanceId,
      itemNames: ['users-api', 'users-db'],
      runId: run.id,
      startRun: true,
    });

    const items = await prisma.instanceItem.findMany({
      where: { instanceId },
      orderBy: { itemDefinitionName: 'asc' },
    });
    expect(items.map((i) => i.itemDefinitionName)).toEqual([
      'users-api',
      'users-db',
    ]);
    expect(
      (await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status,
    ).toBe('RUNNING');
  });

  it('leaves nothing behind when the transaction fails', async () => {
    const run = await prisma.run.create({ data: { status: 'PENDING' } });

    await expect(
      prisma.createInstanceItemsAndStartRun({
        instanceId: 'no-such-instance',
        itemNames: ['users-api'],
        runId: run.id,
        startRun: true,
      }),
    ).rejects.toThrow();

    expect(await prisma.instanceItem.count()).toBe(0);
    expect(
      (await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status,
    ).toBe('PENDING');
  });

  it('pings and vacuums', async () => {
    await expect(prisma.ping()).resolves.toBeNull();
    await expect(prisma.vacuum()).resolves.toBeNull();
  });

  it('fails startup with the fix when migrations never ran', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-ct-spec-'));
    const empty = new PrismaService({
      get: () => `file:${path.join(dir, 'empty.db')}`,
    } as any);
    try {
      await expect(empty.onModuleInit()).rejects.toThrow(
        'Dokkimi database schema is not initialized',
      );
    } finally {
      await empty.onModuleDestroy();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);
});
