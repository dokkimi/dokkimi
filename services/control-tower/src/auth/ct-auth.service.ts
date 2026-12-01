import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as crypto from 'crypto';
import { establishCtToken } from '@dokkimi/config';

/** Who is calling, from the request's bearer token. */
export type Caller =
  | { kind: 'daemon' }
  | { kind: 'instance'; instanceId: string; itemIds: ReadonlySet<string> };

interface InstanceEntry {
  secret: Buffer;
  itemIds: Set<string>;
}

function equalSecret(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Control Tower's two kinds of token.
 *
 * - The daemon token, for the CLI, MCP and service manager: any route. It is
 *   established before Control Tower listens (see `establishCtToken`).
 * - An instance token per running instance, `<instanceId>.<secret>`, held by
 *   that instance's sidecars only: the sidecar routes, for that instance.
 *   Kept in memory and dropped when the instance is torn down.
 */
@Injectable()
export class CtAuthService implements OnModuleInit {
  private readonly logger = new Logger(CtAuthService.name);
  private daemonToken: Buffer = Buffer.alloc(0);
  private readonly instances = new Map<string, InstanceEntry>();

  onModuleInit(): void {
    this.daemonToken = Buffer.from(establishCtToken());
  }

  /** Makes the instance's token; its sidecars get it in `DOKKIMI_TOKEN`. */
  issueInstanceToken(instanceId: string, itemIds: Iterable<string>): string {
    const secret = crypto.randomBytes(32).toString('hex');
    this.instances.set(instanceId, {
      secret: Buffer.from(secret),
      itemIds: new Set(itemIds),
    });
    return `${instanceId}.${secret}`;
  }

  /** The token issued for an instance being deployed. */
  instanceToken(instanceId: string): string {
    const entry = this.instances.get(instanceId);
    if (!entry) {
      throw new Error(`No token issued for instance ${instanceId}`);
    }
    return `${instanceId}.${entry.secret.toString()}`;
  }

  revokeInstanceToken(instanceId: string): void {
    if (this.instances.delete(instanceId)) {
      this.logger.debug(`Revoked the token of instance ${instanceId}`);
    }
  }

  /** The caller a bearer token stands for, or null for none or a wrong one. */
  authenticate(token: string | undefined): Caller | null {
    if (!token) {
      return null;
    }
    const given = Buffer.from(token);
    if (equalSecret(given, this.daemonToken)) {
      return { kind: 'daemon' };
    }
    const dot = token.lastIndexOf('.');
    if (dot <= 0) {
      return null;
    }
    const instanceId = token.slice(0, dot);
    const entry = this.instances.get(instanceId);
    if (
      !entry ||
      !equalSecret(Buffer.from(token.slice(dot + 1)), entry.secret)
    ) {
      return null;
    }
    return { kind: 'instance', instanceId, itemIds: entry.itemIds };
  }
}
