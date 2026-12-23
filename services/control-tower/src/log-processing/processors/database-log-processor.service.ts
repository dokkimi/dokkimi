import { Injectable, Logger } from '@nestjs/common';
import { DatabaseLogMessageDto } from '../dto/database-log-message.dto';
import { NamespaceValidationService } from '../namespace-validation/namespace-validation.service';
import {
  EnqueueResult,
  LogStoreService,
} from '../../log-store/log-store.service';
import { databaseRow } from '../../log-store/log-rows';

@Injectable()
export class DatabaseLogProcessorService {
  private readonly logger = new Logger(DatabaseLogProcessorService.name);

  constructor(
    private readonly logStore: LogStoreService,
    private readonly namespaceValidation: NamespaceValidationService,
  ) {}

  /** Queues a database log for storage; `skipped` for an unknown instance */
  async process(
    message: DatabaseLogMessageDto,
    instanceId: string,
  ): Promise<EnqueueResult | 'skipped'> {
    if (!(await this.namespaceValidation.validateInstance(instanceId))) {
      this.logger.warn(
        `Skipping database log for invalid instance: ${instanceId}`,
      );
      return 'skipped';
    }
    return this.logStore.enqueue('database', [databaseRow(message)]);
  }
}
