import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CtAuthService } from './ct-auth.service';
import { CtAuthGuard } from './ct-auth.guard';
import { SidecarBindingInterceptor } from './sidecar-binding.interceptor';

/**
 * Who may call Control Tower: the daemon token, instance tokens, and the
 * `Host` check. Global, so the deployer can issue instance tokens and every
 * controller can mark its sidecar routes.
 */
@Global()
@Module({
  providers: [
    CtAuthService,
    SidecarBindingInterceptor,
    { provide: APP_GUARD, useClass: CtAuthGuard },
  ],
  exports: [CtAuthService, SidecarBindingInterceptor],
})
export class AuthModule {}
