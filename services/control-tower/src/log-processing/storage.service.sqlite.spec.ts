import { PrismaService } from '../prisma/prisma.service';
import { openSqliteTestDb } from '../prisma/sqlite-test-db';
import { StorageService } from './storage.service';

// Sidecars retry log delivery; the dedup relies on the real unique constraint
describe('StorageService (SQLite)', () => {
  let db: Awaited<ReturnType<typeof openSqliteTestDb>>;
  let prisma: PrismaService;
  let storage: StorageService;
  let instanceId: string;

  beforeAll(async () => {
    db = await openSqliteTestDb();
    prisma = db.prisma;
    storage = new StorageService(prisma);
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    await prisma.namespaceInstance.deleteMany();
    const instance = await prisma.namespaceInstance.create({
      data: { name: 'api-tests', status: 'RUNNING' },
    });
    instanceId = instance.id;
  });

  describe('a retried delivery', () => {
    it('stores an HTTP log once', async () => {
      const log = {
        logId: 'log-1',
        instanceId,
        method: 'GET',
        url: 'http://users-api:8080/users/1',
        statusCode: 200,
        timestamp: '2026-12-12T10:00:00.123Z',
      };

      expect(await storage.storeHttpLog(log)).not.toBe('');
      expect(await storage.storeHttpLog(log)).toBe('');

      expect(await prisma.httpLog.count({ where: { instanceId } })).toBe(1);
    });

    it('stores a broker message log once', async () => {
      const log = {
        logId: 'log-2',
        instanceId,
        brokerType: 'kafka',
        brokerName: 'events',
        operation: 'produce',
        body: { topic: 'orders', value: { id: 7 } },
        timestamp: '2026-12-12T10:00:00.123Z',
      };

      expect(await storage.storeMessageLog(log)).not.toBe('');
      expect(await storage.storeMessageLog(log)).toBe('');

      expect(await prisma.messageLog.count({ where: { instanceId } })).toBe(1);
    });
  });

  it('stores one assertion row per result, in order, keeping failures', async () => {
    await storage.storeTestValidationResults({
      instanceId,
      stepIndex: 3,
      passed: false,
      assertions: [
        {
          path: 'response.status',
          operator: 'eq',
          passed: true,
          expected: 200,
          actual: 200,
          blockIndex: 0,
          resultKind: 'field',
        },
        {
          path: 'response.body.name',
          operator: 'eq',
          passed: false,
          expected: 'Ada',
          actual: 'Bob',
          error: 'expected "Ada", got "Bob"',
          blockIndex: 0,
          resultKind: 'field',
        },
      ],
    });

    const rows = await prisma.assertionResult.findMany({
      where: { instanceId },
      orderBy: { assertionIndex: 'asc' },
    });
    expect(
      rows.map((r) => [r.stepIndex, r.assertionIndex, r.path, r.passed]),
    ).toEqual([
      [3, 0, 'response.status', true],
      [3, 1, 'response.body.name', false],
    ]);
    expect(rows[1]).toMatchObject({
      expected: 'Ada',
      actual: 'Bob',
      error: 'expected "Ada", got "Bob"',
    });
  });
});
