import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { RunStorageService } from './run-storage.service';

@Module({
  imports: [PrismaModule],
  providers: [RunStorageService],
  exports: [RunStorageService],
})
export class StorageModule {}
