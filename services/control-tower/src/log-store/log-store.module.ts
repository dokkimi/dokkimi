import { Global, Module } from '@nestjs/common';
import { LogStoreService } from './log-store.service';

@Global()
@Module({
  providers: [LogStoreService],
  exports: [LogStoreService],
})
export class LogStoreModule {}
