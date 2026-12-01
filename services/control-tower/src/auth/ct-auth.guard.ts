import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isIP } from 'net';
import { getConfig } from '@dokkimi/config';
import { CtAuthService } from './ct-auth.service';
import {
  AuthedRequest,
  PUBLIC_ROUTE,
  SIDECAR_ROUTE,
  SidecarScope,
} from './auth.constants';

export const ALLOWED_HOSTS_ENV = 'DOKKIMI_CT_ALLOWED_HOSTS';

/**
 * The names a request may address Control Tower by. Anything else is refused,
 * which stops DNS rebinding: a page whose own hostname resolves to 127.0.0.1
 * is same-origin to the browser, but sends its own hostname.
 *
 * `0.0.0.0` is safe to allow: CI sets `CONTROL_TOWER_HOST=0.0.0.0` and the CLI
 * calls that address as it is; a rebinding page never sends it, and a page
 * calling it directly is cross-origin.
 *
 * Any IP address is allowed too (`isAllowedHost`): rebinding needs a hostname
 * the attacker controls, and a page calling an IP is cross-origin. The
 * interceptor checks a service's health at its container IP, which is how
 * Control Tower run as a Dokkimi service is addressed.
 */
export function allowedHosts(): Set<string> {
  const extra = (process.env[ALLOWED_HOSTS_ENV] ?? '')
    .split(',')
    .map((h) => h.trim());
  return new Set(
    [
      'localhost',
      '127.0.0.1',
      '[::1]',
      '0.0.0.0',
      'host.docker.internal',
      getConfig().services.controlTower.host,
      ...extra,
    ]
      .filter(Boolean)
      .map((h) => h.toLowerCase()),
  );
}

/** Whether a request may address Control Tower by this hostname. */
export function isAllowedHost(
  hostname: string | undefined,
  hosts: ReadonlySet<string>,
): boolean {
  if (!hostname) {
    return false;
  }
  return hosts.has(hostname) || isIP(hostname.replace(/^\[|\]$/g, '')) !== 0;
}

/** The hostname of a `Host` header, without its port. */
export function hostnameOf(host: string | undefined): string | undefined {
  if (!host) {
    return undefined;
  }
  const end = host.startsWith('[') ? host.indexOf(']') + 1 : host.indexOf(':');
  return (end > 0 ? host.slice(0, end) : host).toLowerCase();
}

/**
 * Every request: the `Host` check first, then the bearer token.
 *
 * - `@PublicRoute()`: open; the caller, if any, is on the request.
 * - Daemon token: any route.
 * - Instance token: `@SidecarRoute()` routes only, and one naming an instance
 *   in its path only for its own (`SidecarBindingInterceptor` binds the body).
 * - Anything else: 401, with no detail.
 */
@Injectable()
export class CtAuthGuard implements CanActivate {
  private readonly hosts = allowedHosts();

  constructor(
    private readonly auth: CtAuthService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!isAllowedHost(hostnameOf(req.headers.host), this.hosts)) {
      throw new ForbiddenException('Host not allowed');
    }

    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ')
      ? header.slice('Bearer '.length).trim()
      : undefined;
    const caller = this.auth.authenticate(token);
    req.dokkimiCaller = caller;

    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets)) {
      return true;
    }
    if (caller?.kind === 'daemon') {
      return true;
    }
    const scope = this.reflector.get<SidecarScope | undefined>(
      SIDECAR_ROUTE,
      ctx.getHandler(),
    );
    if (caller?.kind === 'instance' && scope) {
      if (
        scope.instanceParam &&
        req.params[scope.instanceParam] !== caller.instanceId
      ) {
        throw new UnauthorizedException();
      }
      return true;
    }
    throw new UnauthorizedException();
  }
}
