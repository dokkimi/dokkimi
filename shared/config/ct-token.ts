import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { DOKKIMI_DIR } from './paths';

/**
 * Control Tower's daemon token: every route but the open `GET /health` needs
 * it, sent as `Authorization: Bearer <token>`.
 *
 * - `DOKKIMI_CT_TOKEN` set: it is the token, and no file is written. That's
 *   Control Tower in a container, and a remote Control Tower and its clients.
 * - Otherwise Control Tower generates one when it starts and writes it to
 *   `~/.dokkimi/ct-token` (mode 0600) before it listens, where the CLI, the
 *   MCP server and the service manager read it.
 */
export const CT_TOKEN_ENV = 'DOKKIMI_CT_TOKEN';
export const CT_TOKEN_PATH = path.join(DOKKIMI_DIR, 'ct-token');

/** The daemon token a client sends: the variable, else the file. */
export function readCtToken(): string | undefined {
  const fromEnv = process.env[CT_TOKEN_ENV];
  if (fromEnv) {
    return fromEnv;
  }
  try {
    return fs.readFileSync(CT_TOKEN_PATH, 'utf-8').trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The `Authorization` header for Control Tower, or none without a token. */
export function ctAuthHeaders(): Record<string, string> {
  const token = readCtToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Control Tower's side: the variable's value, or a new token written to the
 * file. The file is written to a temporary name and renamed, so a reader
 * never sees half a token.
 */
export function establishCtToken(): string {
  const fromEnv = process.env[CT_TOKEN_ENV];
  if (fromEnv) {
    return fromEnv;
  }
  const token = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(CT_TOKEN_PATH), { recursive: true });
  const tmp = `${CT_TOKEN_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, token, { mode: 0o600 });
  fs.renameSync(tmp, CT_TOKEN_PATH);
  return token;
}
