import { LogProcessorController } from './log-processor.controller';

describe('LogProcessorController', () => {
  let controller: LogProcessorController;

  const mockHttpLogProcessor: any = {
    process: jest.fn().mockResolvedValue('ok'),
  };

  const mockConsoleLogProcessor: any = {
    processRawLogs: jest.fn().mockResolvedValue('ok'),
  };

  const mockDatabaseLogProcessor: any = {
    process: jest.fn().mockResolvedValue('ok'),
  };

  const mockTestExecutionLogProcessor: any = {
    process: jest.fn().mockResolvedValue('ok'),
  };

  const mockTestValidationLogProcessor: any = {
    process: jest.fn().mockResolvedValue(undefined),
  };

  const mockMessageLogProcessor: any = {
    process: jest.fn().mockResolvedValue('ok'),
  };

  const mockTelemetry: any = {
    track: jest.fn(),
  };

  const res: any = {
    status: jest.fn().mockReturnThis(),
    setHeader: jest.fn().mockReturnThis(),
  };

  beforeEach(() => {
    controller = new LogProcessorController(
      mockHttpLogProcessor,
      mockConsoleLogProcessor,
      mockDatabaseLogProcessor,
      mockMessageLogProcessor,
      mockTestExecutionLogProcessor,
      mockTestValidationLogProcessor,
      mockTelemetry,
    );
    jest.clearAllMocks();
    for (const p of [
      mockHttpLogProcessor,
      mockDatabaseLogProcessor,
      mockMessageLogProcessor,
      mockTestExecutionLogProcessor,
    ]) {
      p.process.mockResolvedValue('ok');
    }
    mockConsoleLogProcessor.processRawLogs.mockResolvedValue('ok');
  });

  describe('when logs are not accepted', () => {
    it.each([
      ['busy', 429],
      ['unavailable', 503],
    ])(
      'answers %s with %i and Retry-After, and counts nothing',
      async (result, status) => {
        mockHttpLogProcessor.process.mockResolvedValue(result);

        expect(
          await controller.receiveHttpLog({ instanceId: 'inst-1' } as any, res),
        ).toEqual({ received: false });
        expect(res.status).toHaveBeenCalledWith(status);
        expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '1');

        controller.onModuleDestroy();
        expect(mockTelemetry.track).not.toHaveBeenCalled();
      },
    );

    it('answers a skipped record (unknown instance) as received', async () => {
      mockConsoleLogProcessor.processRawLogs.mockResolvedValue('skipped');

      expect(
        await controller.receiveConsoleLog(
          { log: 'x', instanceId: 'gone' } as any,
          res,
        ),
      ).toEqual({ received: true });
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe('receiveHttpLog', () => {
    it('processes via httpLogProcessor and returns received', async () => {
      const message = { instanceId: 'inst-1', method: 'GET', url: '/api' };

      const result = await controller.receiveHttpLog(message as any, res);

      expect(mockHttpLogProcessor.process).toHaveBeenCalledWith(
        message,
        'inst-1',
      );
      expect(result).toEqual({ received: true });
    });
  });

  describe('receiveConsoleLog', () => {
    it('processes single message via consoleLogProcessor', async () => {
      const message = { log: 'hello', instanceId: 'inst-1' };

      const result = await controller.receiveConsoleLog(message as any, res);

      expect(mockConsoleLogProcessor.processRawLogs).toHaveBeenCalledWith(
        message,
      );
      expect(result).toEqual({ received: true });
    });

    it('processes array of messages', async () => {
      const messages = [
        { log: 'line1', instanceId: 'inst-1' },
        { log: 'line2', instanceId: 'inst-1' },
      ];

      const result = await controller.receiveConsoleLog(messages as any, res);

      expect(mockConsoleLogProcessor.processRawLogs).toHaveBeenCalledWith(
        messages,
      );
      expect(result).toEqual({ received: true });
    });
  });

  describe('receiveDatabaseLog', () => {
    it('processes database log and returns received', async () => {
      const body = {
        instanceId: 'inst-1',
        instanceItemId: 'item-1',
        databaseType: 'postgres',
        databaseName: 'users',
        query: 'SELECT 1',
        success: true,
        duration: 5,
        timestamp: '2026-01-01T00:00:00Z',
      };

      const result = await controller.receiveDatabaseLog(body, res);

      expect(mockDatabaseLogProcessor.process).toHaveBeenCalledWith(
        expect.objectContaining({
          instanceId: 'inst-1',
          databaseType: 'postgres',
          query: 'SELECT 1',
        }),
        'inst-1',
      );
      expect(result).toEqual({ received: true });
    });

    it('passes all fields to processor', async () => {
      const body = {
        instanceId: 'inst-1',
        instanceItemId: 'item-1',
        databaseType: 'postgres',
        databaseName: 'db',
        query: 'INSERT',
        params: { '0': 'a', '1': 'b' },
        success: false,
        data: undefined,
        rowsAffected: 0,
        error: 'constraint violation',
        duration: 12,
        timestamp: '2026-01-01T00:00:00Z',
      };

      await controller.receiveDatabaseLog(body, res);

      const call = mockDatabaseLogProcessor.process.mock.calls[0][0];
      expect(call.params).toEqual({ '0': 'a', '1': 'b' });
      expect(call.error).toBe('constraint violation');
      expect(call.rowsAffected).toBe(0);
    });
  });

  describe('receiveTestExecutionLog', () => {
    it('processes test execution log and returns received', async () => {
      const message = {
        instanceId: 'inst-1',
        eventType: 'TEST_STARTED',
        message: 'Running test',
      };

      const result = await controller.receiveTestExecutionLog(
        message as any,
        res,
      );

      expect(mockTestExecutionLogProcessor.process).toHaveBeenCalledWith(
        message,
        'inst-1',
      );
      expect(result).toEqual({ received: true });
    });
  });

  describe('receiveTestValidationLog', () => {
    it('processes test validation log and returns received', async () => {
      const message = {
        instanceId: 'inst-1',
        stepIndex: 0,
        assertions: [
          {
            passed: true,
            path: 'response.status',
            operator: 'eq',
            expected: 200,
            actual: 200,
            resultKind: 'field',
          },
        ],
      };

      const result = await controller.receiveTestValidationLog(message as any);

      expect(mockTestValidationLogProcessor.process).toHaveBeenCalledWith(
        message,
        'inst-1',
      );
      expect(result).toEqual({ received: true });
    });
  });

  describe('lifecycle and telemetry batching', () => {
    it('onModuleInit sets up batch timer', () => {
      jest.useFakeTimers();
      controller.onModuleInit();

      expect(() => jest.advanceTimersByTime(30000)).not.toThrow();

      controller.onModuleDestroy();
      jest.useRealTimers();
    });

    it('onModuleDestroy clears timer and flushes', async () => {
      jest.useFakeTimers();
      controller.onModuleInit();

      await controller.receiveHttpLog({ instanceId: 'inst-1' } as any, res);
      controller.onModuleDestroy();

      expect(mockTelemetry.track).toHaveBeenCalledWith(
        'lps_logs_batch',
        expect.objectContaining({
          http_log_count: 1,
          console_log_count: 0,
          database_log_count: 0,
          test_execution_log_count: 0,
        }),
      );
      jest.useRealTimers();
    });

    it('flushBatchTelemetry skips when no logs received', () => {
      controller.onModuleDestroy();

      expect(mockTelemetry.track).not.toHaveBeenCalled();
    });

    it('counts log types correctly across multiple calls', async () => {
      await controller.receiveHttpLog({ instanceId: 'inst-1' } as any, res);
      await controller.receiveHttpLog({ instanceId: 'inst-1' } as any, res);
      await controller.receiveConsoleLog(
        {
          log: 'x',
          instanceId: 'inst-1',
        } as any,
        res,
      );
      await controller.receiveDatabaseLog(
        {
          instanceId: 'inst-1',
          databaseType: 'pg',
          databaseName: 'db',
          query: 'q',
          success: true,
        },
        res,
      );
      await controller.receiveTestExecutionLog(
        {
          instanceId: 'inst-1',
          eventType: 'E',
        } as any,
        res,
      );

      controller.onModuleDestroy();

      expect(mockTelemetry.track).toHaveBeenCalledWith(
        'lps_logs_batch',
        expect.objectContaining({
          http_log_count: 2,
          console_log_count: 1,
          database_log_count: 1,
          test_execution_log_count: 1,
        }),
      );
    });

    it('counts array console log messages correctly', async () => {
      const messages = [
        { log: 'a', instanceId: 'inst-1' },
        { log: 'b', instanceId: 'inst-1' },
        { log: 'c', instanceId: 'inst-1' },
      ];
      await controller.receiveConsoleLog(messages as any, res);

      controller.onModuleDestroy();

      expect(mockTelemetry.track).toHaveBeenCalledWith(
        'lps_logs_batch',
        expect.objectContaining({
          console_log_count: 3,
        }),
      );
    });

    it('resets counters after flush', async () => {
      jest.useFakeTimers();
      controller.onModuleInit();

      await controller.receiveHttpLog({ instanceId: 'inst-1' } as any, res);

      jest.advanceTimersByTime(30000);

      expect(mockTelemetry.track).toHaveBeenCalledTimes(1);
      mockTelemetry.track.mockClear();

      jest.advanceTimersByTime(30000);

      expect(mockTelemetry.track).not.toHaveBeenCalled();

      controller.onModuleDestroy();
      jest.useRealTimers();
    });
  });
});
