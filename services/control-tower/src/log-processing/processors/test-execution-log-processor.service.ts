import { Injectable, Logger } from '@nestjs/common';
import { TestExecutionLogMessageDto } from '../dto/test-execution-log-message.dto';
import { NamespaceValidationService } from '../namespace-validation/namespace-validation.service';
import {
  EnqueueResult,
  LogStoreService,
} from '../../log-store/log-store.service';
import { testExecutionRow } from '../../log-store/log-rows';

@Injectable()
export class TestExecutionLogProcessorService {
  private readonly logger = new Logger(TestExecutionLogProcessorService.name);

  constructor(
    private readonly logStore: LogStoreService,
    private readonly namespaceValidation: NamespaceValidationService,
  ) {}

  /** Queues a test execution log for storage; `skipped` for an unknown instance */
  async process(
    message: TestExecutionLogMessageDto,
    instanceId: string,
  ): Promise<EnqueueResult | 'skipped'> {
    if (!(await this.namespaceValidation.validateInstance(instanceId))) {
      this.logger.warn(
        `Skipping test execution log for invalid instance: ${instanceId}`,
      );
      return 'skipped';
    }
    return this.logStore.enqueue('test-execution', [testExecutionRow(message)]);
  }
}
