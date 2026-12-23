import { Injectable, Logger } from '@nestjs/common';
import { MessageLogMessageDto } from '../dto/message-log-message.dto';
import { NamespaceValidationService } from '../namespace-validation/namespace-validation.service';
import {
  EnqueueResult,
  LogStoreService,
} from '../../log-store/log-store.service';
import { messageRow } from '../../log-store/log-rows';

@Injectable()
export class MessageLogProcessorService {
  private readonly logger = new Logger(MessageLogProcessorService.name);

  constructor(
    private readonly logStore: LogStoreService,
    private readonly namespaceValidation: NamespaceValidationService,
  ) {}

  /** Queues a broker message log for storage; `skipped` for an unknown instance */
  async process(
    message: MessageLogMessageDto,
    instanceId: string,
  ): Promise<EnqueueResult | 'skipped'> {
    if (!(await this.namespaceValidation.validateInstance(instanceId))) {
      this.logger.warn(
        `Skipping message log for invalid instance: ${instanceId}`,
      );
      return 'skipped';
    }
    return this.logStore.enqueue('message', [messageRow(message)]);
  }
}
