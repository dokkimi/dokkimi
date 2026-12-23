import { InstanceStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { openSqliteTestDb } from '../prisma/sqlite-test-db';
import { RunsService } from './runs.service';

// handleValidationComplete against a real SQLite database: the guards live in
// the SQL `where`, so only a real database shows which result wins.
describe('RunsService.handleValidationComplete (SQLite)', () => {
  let db: Awaited<ReturnType<typeof openSqliteTestDb>>;
  let prisma: PrismaService;
  let service: RunsService;

  const lifecycle = { stopInstance: jest.fn() };
  const scheduler = { handleInstancesStopped: jest.fn() };

  beforeAll(async () => {
    db = await openSqliteTestDb();
    prisma = db.prisma;
    service = new RunsService(
      prisma,
      {} as any,
      lifecycle as any,
      {} as any,
      {} as any,
      {} as any,
      scheduler as any,
      {} as any,
    );
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    lifecycle.stopInstance.mockReset().mockResolvedValue(undefined);
    scheduler.handleInstancesStopped.mockReset().mockResolvedValue(undefined);
    await prisma.run.deleteMany();
  });

  const createInstance = async (status: InstanceStatus) => {
    const run = await prisma.run.create({ data: { status: 'RUNNING' } });
    return prisma.namespaceInstance.create({
      data: { name: 'api-tests', status, runId: run.id },
    });
  };

  const stored = (id: string) =>
    prisma.namespaceInstance.findUniqueOrThrow({ where: { id } });

  it('stores PASSED with its completion time for a running instance', async () => {
    const instance = await createInstance(InstanceStatus.RUNNING);

    await service.handleValidationComplete(instance.id, true);

    const row = await stored(instance.id);
    expect(row.testStatus).toBe('PASSED');
    expect(Object.prototype.toString.call(row.testCompletedAt)).toBe(
      '[object Date]',
    );
    expect(row.errorMessage).toBeNull();
    expect(lifecycle.stopInstance).toHaveBeenCalledWith(instance.id);
  });

  it('stores FAILED with the error message', async () => {
    const instance = await createInstance(InstanceStatus.STARTING);

    await service.handleValidationComplete(
      instance.id,
      false,
      'Step 2 failed: expected status 200, got 503',
    );

    const row = await stored(instance.id);
    expect(row.testStatus).toBe('FAILED');
    expect(row.errorMessage).toBe(
      'Step 2 failed: expected status 200, got 503',
    );
  });

  it('keeps the first result when a late one arrives', async () => {
    const instance = await createInstance(InstanceStatus.RUNNING);

    await service.handleValidationComplete(instance.id, true);
    const first = await stored(instance.id);
    await service.handleValidationComplete(instance.id, false, 'late');

    const row = await stored(instance.id);
    expect(row.testStatus).toBe('PASSED');
    expect(row.errorMessage).toBeNull();
    expect(row.testCompletedAt).toEqual(first.testCompletedAt);
    expect(lifecycle.stopInstance).toHaveBeenCalledTimes(1);
  });

  it('ignores a result for an instance that was already stopped', async () => {
    const instance = await createInstance(InstanceStatus.STOPPED);

    await service.handleValidationComplete(instance.id, true);

    const row = await stored(instance.id);
    expect(row.testStatus).toBeNull();
    expect(row.testCompletedAt).toBeNull();
    expect(lifecycle.stopInstance).not.toHaveBeenCalled();
  });
});
