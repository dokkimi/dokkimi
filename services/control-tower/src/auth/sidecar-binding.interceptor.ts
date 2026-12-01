import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { AuthedRequest, SIDECAR_ROUTE, SidecarScope } from './auth.constants';

/**
 * Binds a sidecar's request to the instance of its token: sets the body's
 * instance field on every entry (`/logs/console` takes an array) and refuses
 * an `instanceItemId` that isn't one of the instance's items.
 *
 * An interceptor, not part of the guard: `/artifacts` is multipart, and its
 * body exists only once multer has run, after the guards.
 */
@Injectable()
export class SidecarBindingInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const caller = req.dokkimiCaller;
    if (caller?.kind === 'instance') {
      const scope =
        this.reflector.get<SidecarScope>(SIDECAR_ROUTE, ctx.getHandler()) ?? {};
      const body: unknown = req.body;
      const entries = Array.isArray(body) ? body : [body];
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') {
          continue;
        }
        const record = entry as Record<string, unknown>;
        if (scope.instanceField) {
          record[scope.instanceField] = caller.instanceId;
        }
        const itemId = record.instanceItemId;
        if (
          typeof itemId === 'string' &&
          itemId !== '' &&
          !caller.itemIds.has(itemId)
        ) {
          throw new ForbiddenException();
        }
      }
    }
    return next.handle();
  }
}
