import { ConsoleLogProcessorService } from './console-log-processor.service';
import { RawConsoleLogDto } from '../dto/raw-console-log.dto';

describe('ConsoleLogProcessorService', () => {
  const instanceId = 'test-instance';
  const logStore = { enqueue: jest.fn(), countDrop: jest.fn() };
  const validation = { validateInstance: jest.fn() };
  const service = new ConsoleLogProcessorService(
    logStore as any,
    validation as any,
  );

  /** The rows of the last enqueue */
  const queued = () => logStore.enqueue.mock.calls.at(-1)?.[1];

  beforeEach(() => {
    logStore.enqueue.mockReset().mockReturnValue('ok');
    logStore.countDrop.mockReset();
    validation.validateInstance.mockReset().mockResolvedValue(true);
  });

  describe('processRawLogs', () => {
    it('queues a CRI line with its level, message and time', async () => {
      const result = await service.processRawLogs({
        instanceId,
        log: '2025-11-27T17:50:38.989Z stdout F [WARN] Warning message',
        stream: 'stdout',
      });

      expect(result).toBe('ok');
      expect(validation.validateInstance).toHaveBeenCalledWith(instanceId);
      expect(logStore.enqueue).toHaveBeenCalledWith('console', [
        {
          instanceId,
          instanceItemId: null,
          level: 'WARN',
          message: '[WARN] Warning message',
          timestamp: Date.parse('2025-11-27T17:50:38.989Z'),
        },
      ]);
    });

    it('queues an array in one call', async () => {
      await service.processRawLogs([
        {
          instanceId,
          log: '2025-11-27T17:50:38.989944416Z stdout F [INFO] First log',
        },
        {
          instanceId,
          log: '2025-11-27T17:50:39.000000000Z stderr F [ERROR] Second log',
        },
      ]);

      expect(logStore.enqueue).toHaveBeenCalledTimes(1);
      expect(queued()).toEqual([
        expect.objectContaining({ level: 'INFO', message: '[INFO] First log' }),
        expect.objectContaining({
          level: 'ERROR',
          message: '[ERROR] Second log',
        }),
      ]);
    });

    it("answers what the log store answered (busy: the sender's 429)", async () => {
      logStore.enqueue.mockReturnValue('busy');

      expect(
        await service.processRawLogs({ instanceId, log: '[INFO] hello' }),
      ).toBe('busy');
    });

    it('skips lines without an instance or of an unknown one', async () => {
      validation.validateInstance.mockImplementation(
        async (id: string) => id === instanceId,
      );

      const result = await service.processRawLogs([
        { log: '[INFO] no instance' } as RawConsoleLogDto,
        { instanceId: 'unknown', log: '[INFO] unknown instance' },
        { instanceId, log: '[INFO] kept' },
      ]);

      expect(result).toBe('ok');
      expect(queued()).toEqual([
        expect.objectContaining({ message: '[INFO] kept' }),
      ]);
    });

    it('queues nothing when every line is skipped', async () => {
      validation.validateInstance.mockResolvedValue(false);

      expect(
        await service.processRawLogs({ instanceId, log: '[INFO] x' }),
      ).toBe('skipped');
      expect(logStore.enqueue).not.toHaveBeenCalled();
    });

    it("uses the record's time for a line without a CRI timestamp", async () => {
      await service.processRawLogs({
        instanceId,
        log: '[DEBUG] Simple log message',
        time: '2025-11-27T17:50:38.000Z',
      });

      expect(queued()[0]).toMatchObject({
        level: 'DEBUG',
        message: '[DEBUG] Simple log message',
        timestamp: Date.parse('2025-11-27T17:50:38.000Z'),
      });
    });

    it('reads a JSON-wrapped line', async () => {
      await service.processRawLogs({
        instanceId,
        log: '{"log":"[ERROR] boom\\n","stream":"stderr","time":"2026-01-25T20:40:53.405Z"}',
      });

      expect(queued()[0]).toMatchObject({
        level: 'ERROR',
        message: '[ERROR] boom',
        timestamp: Date.parse('2026-01-25T20:40:53.405Z'),
      });
    });

    it.each([
      ['[ERROR] Error message', 'ERROR'],
      ['[WARN] Warning message', 'WARN'],
      ['[DEBUG] Debug message', 'DEBUG'],
      ['[INFO] Info message', 'INFO'],
      ['ERROR: Something went wrong', 'ERROR'],
      ['WARN: This is a warning', 'WARN'],
      ['DEBUG: Debug info', 'DEBUG'],
      ['INFO: Information', 'INFO'],
      ['No level prefix', 'INFO'],
      ['', 'INFO'],
    ])('reads the level of %j as %s', async (log, level) => {
      await service.processRawLogs({ instanceId, log });

      expect(queued()[0]).toMatchObject({ level, message: log });
    });

    it('keeps the instance item', async () => {
      await service.processRawLogs({
        instanceId,
        instanceItemId: 'service-id-123',
        log: '[INFO] Service heartbeat',
      });

      expect(queued()[0]).toMatchObject({ instanceItemId: 'service-id-123' });
    });
  });

  describe('collect', () => {
    it('queues a collected line without looking the instance up', () => {
      service.collect({ instanceId, log: '[INFO] from the proxy' });

      expect(validation.validateInstance).not.toHaveBeenCalled();
      expect(queued()).toEqual([
        expect.objectContaining({
          instanceId,
          message: '[INFO] from the proxy',
        }),
      ]);
      expect(logStore.countDrop).not.toHaveBeenCalled();
    });

    it("counts a line the log store couldn't take as dropped", () => {
      logStore.enqueue.mockReturnValue('busy');

      service.collect({ instanceId, log: '[INFO] lost' });

      expect(logStore.countDrop).toHaveBeenCalledWith(instanceId, 'console');
    });
  });
});
