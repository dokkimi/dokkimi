import { Injectable, Logger } from '@nestjs/common';
import { HttpLogMessage } from '../../types/messages';
import { NamespaceValidationService } from '../namespace-validation/namespace-validation.service';
import {
  EnqueueResult,
  LogStoreService,
} from '../../log-store/log-store.service';
import { httpRow } from '../../log-store/log-rows';

@Injectable()
export class HttpLogProcessorService {
  private readonly logger = new Logger(HttpLogProcessorService.name);

  constructor(
    private readonly logStore: LogStoreService,
    private readonly namespaceValidation: NamespaceValidationService,
  ) {}

  /** Queues an HTTP log for storage; `skipped` for an unknown instance */
  async process(
    message: HttpLogMessage,
    instanceId: string,
  ): Promise<EnqueueResult | 'skipped'> {
    if (!(await this.namespaceValidation.validateInstance(instanceId))) {
      this.logger.warn(`Skipping HTTP log for invalid instance: ${instanceId}`);
      return 'skipped';
    }
    return this.logStore.enqueue('http', [httpRow(message)]);
  }
}
