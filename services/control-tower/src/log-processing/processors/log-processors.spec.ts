import { HttpLogProcessorService } from './http-log-processor.service';
import { DatabaseLogProcessorService } from './database-log-processor.service';
import { MessageLogProcessorService } from './message-log-processor.service';
import { TestExecutionLogProcessorService } from './test-execution-log-processor.service';
import {
  databaseRow,
  httpRow,
  messageRow,
  testExecutionRow,
} from '../../log-store/log-rows';

// The single-record processors: check the instance, queue the row
describe.each([
  {
    name: 'HttpLogProcessorService',
    Processor: HttpLogProcessorService,
    kind: 'http',
    message: {
      instanceId: 'inst-1',
      method: 'GET',
      url: '/api/test',
      timestamp: '2026-12-12T10:00:00Z',
    },
    row: httpRow,
  },
  {
    name: 'DatabaseLogProcessorService',
    Processor: DatabaseLogProcessorService,
    kind: 'database',
    message: {
      instanceId: 'inst-1',
      databaseType: 'postgres',
      databaseName: 'users-db',
      query: 'SELECT 1',
      success: true,
      timestamp: '2026-12-12T10:00:00Z',
    },
    row: databaseRow,
  },
  {
    name: 'MessageLogProcessorService',
    Processor: MessageLogProcessorService,
    kind: 'message',
    message: {
      instanceId: 'inst-1',
      brokerType: 'amqp',
      brokerName: 'events',
      operation: 'publish',
      timestamp: '2026-12-12T10:00:00Z',
    },
    row: messageRow,
  },
  {
    name: 'TestExecutionLogProcessorService',
    Processor: TestExecutionLogProcessorService,
    kind: 'test-execution',
    message: {
      instanceId: 'inst-1',
      eventType: 'STEP_STARTED',
      message: 'Step 0 started',
      stepIndex: 0,
      timestamp: '2026-12-12T10:00:00Z',
    },
    row: testExecutionRow,
  },
])('$name', ({ Processor, kind, message, row }) => {
  const logStore = { enqueue: jest.fn() };
  const validation = { validateInstance: jest.fn() };
  const processor = new Processor(logStore as any, validation as any);

  beforeEach(() => {
    logStore.enqueue.mockReset().mockReturnValue('ok');
    validation.validateInstance.mockReset().mockResolvedValue(true);
  });

  it("queues the record's row and answers what the log store answered", async () => {
    logStore.enqueue.mockReturnValue('busy');

    expect(await processor.process(message as any, 'inst-1')).toBe('busy');

    expect(validation.validateInstance).toHaveBeenCalledWith('inst-1');
    expect(logStore.enqueue).toHaveBeenCalledWith(kind, [row(message as any)]);
  });

  it('skips an unknown instance', async () => {
    validation.validateInstance.mockResolvedValue(false);

    expect(await processor.process(message as any, 'inst-1')).toBe('skipped');
    expect(logStore.enqueue).not.toHaveBeenCalled();
  });
});
