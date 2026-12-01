import type { Request } from 'express';
import type { Caller } from './ct-auth.service';

export const PUBLIC_ROUTE = 'dokkimi:public-route';
export const SIDECAR_ROUTE = 'dokkimi:sidecar-route';

export interface SidecarScope {
  /** The body field that names the instance; set from the token */
  instanceField?: 'instanceId' | 'testRunId';
  /** The route parameter that names the instance; must match the token */
  instanceParam?: string;
}

export type AuthedRequest = Request & { dokkimiCaller?: Caller | null };
