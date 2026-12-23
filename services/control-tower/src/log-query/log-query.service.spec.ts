import { LogQueryService } from './log-query.service';

describe('LogQueryService', () => {
  const logStore = { query: jest.fn() };
  const prisma = { assertionResult: { findMany: jest.fn() } };
  const service = new LogQueryService(prisma as any, logStore as any);

  beforeEach(() => {
    logStore.query.mockReset().mockResolvedValue({ logs: [], total: 0 });
    prisma.assertionResult.findMany.mockReset();
  });

  describe('getHttpLogs', () => {
    it('reads the newest requests first, 100 by default', async () => {
      await service.getHttpLogs();

      expect(logStore.query).toHaveBeenCalledWith('http', {
        instanceId: undefined,
        orderBy: 'requestSentAt',
        order: 'desc',
        limit: 100,
        offset: 0,
      });
    });

    it('filters by instance and pages', async () => {
      await service.getHttpLogs('ns-1', 10, 20);

      expect(logStore.query).toHaveBeenCalledWith(
        'http',
        expect.objectContaining({ instanceId: 'ns-1', limit: 10, offset: 20 }),
      );
    });

    it('adds each request duration, null without both times', async () => {
      const sent = new Date('2026-12-12T10:00:00.000Z');
      logStore.query.mockResolvedValue({
        logs: [
          {
            id: 'log-1',
            requestSentAt: sent,
            responseReceivedAt: new Date(sent.getTime() + 150),
          },
          { id: 'log-2', requestSentAt: null, responseReceivedAt: sent },
          {
            id: 'log-3',
            requestSentAt: sent,
            responseReceivedAt: new Date(sent.getTime() + 3_600_000),
          },
        ],
        total: 3,
      });

      const result = await service.getHttpLogs('ns-1', 100, 0);

      expect(result.logs.map((l) => l.duration)).toEqual([
        150,
        null,
        3_600_000,
      ]);
      expect(result).toMatchObject({ total: 3, limit: 100, offset: 0 });
    });
  });

  describe('getConsoleLogs', () => {
    it('reads the newest lines first, 100 by default', async () => {
      const result = await service.getConsoleLogs();

      expect(logStore.query).toHaveBeenCalledWith('console', {
        instanceId: undefined,
        instanceItemId: undefined,
        order: 'desc',
        limit: 100,
        offset: 0,
      });
      expect(result).toEqual({ logs: [], total: 0, limit: 100, offset: 0 });
    });

    it('filters by instance and item, and pages', async () => {
      await service.getConsoleLogs('ns-1', 'item-1', 50, 10);

      expect(logStore.query).toHaveBeenCalledWith('console', {
        instanceId: 'ns-1',
        instanceItemId: 'item-1',
        order: 'desc',
        limit: 50,
        offset: 10,
      });
    });
  });

  it('getDatabaseLogs: newest first, 500 by default', async () => {
    await service.getDatabaseLogs('ns-1');

    expect(logStore.query).toHaveBeenCalledWith('database', {
      instanceId: 'ns-1',
      order: 'desc',
      limit: 500,
      offset: 0,
    });
  });

  it('getTestExecutionLogs: in the order they happened, 1000 by default', async () => {
    await service.getTestExecutionLogs('ns-1');

    expect(logStore.query).toHaveBeenCalledWith('test-execution', {
      instanceId: 'ns-1',
      order: 'asc',
      limit: 1000,
      offset: 0,
    });
  });

  it('getMessageLogs: newest first, 500 by default', async () => {
    await service.getMessageLogs('ns-1', 5, 1);

    expect(logStore.query).toHaveBeenCalledWith('message', {
      instanceId: 'ns-1',
      order: 'desc',
      limit: 5,
      offset: 1,
    });
  });

  it('getAssertionResults reads run state, not the log store', async () => {
    prisma.assertionResult.findMany.mockResolvedValue([{ id: 'a-1' }]);

    expect(await service.getAssertionResults('ns-1')).toEqual([{ id: 'a-1' }]);
    expect(prisma.assertionResult.findMany).toHaveBeenCalledWith({
      where: { instanceId: 'ns-1' },
      orderBy: { timestamp: 'asc' },
    });
  });
});
