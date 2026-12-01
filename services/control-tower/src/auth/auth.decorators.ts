import {
  SetMetadata,
  UseInterceptors,
  applyDecorators,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import type { Caller } from './ct-auth.service';
import { SidecarBindingInterceptor } from './sidecar-binding.interceptor';
import {
  AuthedRequest,
  PUBLIC_ROUTE,
  SIDECAR_ROUTE,
  SidecarScope,
} from './auth.constants';

/** Open without a token. The handler sees the caller, if any, with `@CallerOf()`. */
export const PublicRoute = () => SetMetadata(PUBLIC_ROUTE, true);

/**
 * A route sidecars call. An instance token may call it, for its own instance
 * only: the body's instance is replaced by the token's, and an
 * `instanceItemId` of another instance is refused. With the daemon token the
 * body names the instance, as before.
 *
 * Put it above any `@UseInterceptors(FileInterceptor(...))` on the handler:
 * decorators apply bottom-up, so it then runs after the body is parsed.
 */
export const SidecarRoute = (scope: SidecarScope = {}) =>
  applyDecorators(
    SetMetadata(SIDECAR_ROUTE, scope),
    UseInterceptors(SidecarBindingInterceptor),
  );

/** The authenticated caller, or null. */
export const CallerOf = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Caller | null =>
    ctx.switchToHttp().getRequest<AuthedRequest>().dokkimiCaller ?? null,
);
