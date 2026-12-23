import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaModule } from './prisma/prisma.module';
import { LogStoreModule } from './log-store/log-store.module';
import { LoggingModule } from './logging/logging.module';
import { LoggingInterceptor } from './logging/logging.interceptor';
import { TelemetryModule } from './telemetry/telemetry.module';
import { NamespaceModule } from './namespace/namespace.module';
import { HealthModule } from './health/health.module';
import { LogQueryModule } from './log-query/log-query.module';
import { RunsModule } from './runs/runs.module';
import { LogProcessingModule } from './log-processing/log-processing.module';
import { ArtifactsModule } from './artifacts/artifacts.module';
import { BaselinesModule } from './baselines/baselines.module';
import { StorageModule } from './storage/storage.module';
import { AuthModule } from './auth/auth.module';
import { getConfig, resolveConcurrency } from '@dokkimi/config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [
        () => {
          const config = getConfig();
          const concurrency = resolveConcurrency(config);
          return {
            DATABASE_URL: config.database.url,
            STORAGE_DIR: config.storage.dir,
            INIT_FILES_DIR: config.storage.initFilesDir,
            MAX_CONCURRENT_NAMESPACES: concurrency.maxConcurrentTests,
            MAX_BOOTING_NAMESPACES: concurrency.maxBootingTests,
            CIRCUIT_BREAKER_TIMEOUT: config.circuitBreaker?.timeout ?? 3000,
            CIRCUIT_BREAKER_ERROR_THRESHOLD:
              config.circuitBreaker?.errorThresholdPercentage ?? 50,
            CIRCUIT_BREAKER_RESET_TIMEOUT:
              config.circuitBreaker?.resetTimeout ?? 30000,
          };
        },
      ],
    }),
    PrismaModule,
    LogStoreModule,
    AuthModule,
    LoggingModule.forRoot({ serviceName: 'CT', serviceColor: '\x1b[36m' }),
    TelemetryModule.forRoot({ serviceName: 'control-tower' }),
    NamespaceModule,
    HealthModule,
    LogQueryModule,
    RunsModule,
    LogProcessingModule,
    ArtifactsModule,
    BaselinesModule,
    StorageModule,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
  ],
})
export class AppModule {}
