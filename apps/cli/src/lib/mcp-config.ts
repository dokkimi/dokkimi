import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse as parseToml } from 'smol-toml';
import { createFile, replaceFile } from './safe-write';

/**
 * Reads and edits the MCP config files owned by other tools (Claude Code,
 * Cursor, Codex, Gemini CLI, GitHub Copilot). These hold the user's other MCP
 * servers, credentials and project state, so the rule throughout is: if we
 * can't fully understand the file or replace it safely, throw and leave it
 * untouched.
 */

type JsonObject = Record<string, unknown>;

// Each tool's config dir. We register with a tool only when its dir exists,
// so we never create config dirs for tools the user doesn't have; a tool
// installed later is picked up by the next dokkimi command.
export const CLAUDE_DIR =
  process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
export const CURSOR_DIR = path.join(os.homedir(), '.cursor');
export const CODEX_DIR =
  process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
export const GEMINI_DIR = path.join(
  process.env.GEMINI_CLI_HOME || os.homedir(),
  '.gemini',
);
export const COPILOT_DIR =
  process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');

const MCP_ENTRY = { command: 'dokkimi', args: ['mcp'] };

/**
 * dir: the tool's config dir, which must exist for us to register. A .toml
 * file (Codex) gets the entry as a TOML table.
 */
export interface McpConfig {
  path: string;
  dir: string;
  entry?: JsonObject;
}

export const MCP_CONFIGS: McpConfig[] = [
  {
    // Claude Code keeps .claude.json in the home dir, or in CLAUDE_CONFIG_DIR
    path: process.env.CLAUDE_CONFIG_DIR
      ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json')
      : path.join(os.homedir(), '.claude.json'),
    dir: CLAUDE_DIR,
  },
  { path: path.join(CURSOR_DIR, 'mcp.json'), dir: CURSOR_DIR },
  { path: path.join(CODEX_DIR, 'config.toml'), dir: CODEX_DIR },
  { path: path.join(GEMINI_DIR, 'settings.json'), dir: GEMINI_DIR },
  {
    path: path.join(COPILOT_DIR, 'mcp-config.json'),
    dir: COPILOT_DIR,
    entry: { type: 'stdio', ...MCP_ENTRY },
  },
];

/** The configs of the tools that are installed. */
export const installedMcpConfigs = () =>
  MCP_CONFIGS.filter((c) => fs.existsSync(c.dir));

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException).code;
}

/** Returns null only if the file doesn't exist. Throws if it can't be read. */
function readText(configPath: string, format: string): string | null {
  let raw: Buffer;
  try {
    raw = fs.readFileSync(configPath);
  } catch (err) {
    if (errorCode(err) === 'ENOENT') {
      return null;
    }
    throw new Error(
      `could not be read (${errorCode(err) ?? 'unknown error'})`,
      { cause: err },
    );
  }

  try {
    // Rejects invalid UTF-8, which would otherwise be silently replaced on
    // write, and strips a BOM.
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    throw new Error(`is not valid ${format}`);
  }
}

/** Returns null only if the file doesn't exist. Throws if it can't be used. */
function readConfig(
  configPath: string,
): { config: JsonObject; servers: JsonObject } | null {
  const text = readText(configPath, 'JSON');
  if (text === null) {
    return null;
  }

  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch {
    // Don't surface the parser's message: it quotes file contents, which can
    // include credentials.
    throw new Error('is not valid JSON');
  }

  if (!isObject(config)) {
    throw new Error('is not a JSON object');
  }
  const servers = config.mcpServers ?? {};
  if (!isObject(servers)) {
    throw new Error('has an "mcpServers" value that is not an object');
  }
  return { config, servers };
}

const json = (config: JsonObject) => JSON.stringify(config, null, 2) + '\n';

function addJsonEntry(configPath: string, entry: JsonObject): void {
  const current = readConfig(configPath);
  if (!current) {
    // MCP configs can hold credentials of the user's other servers
    createFile(configPath, json({ mcpServers: { dokkimi: entry } }), 0o600);
    return;
  }
  if (current.servers.dokkimi) {
    return;
  }
  replaceFile(
    configPath,
    json({
      ...current.config,
      mcpServers: { ...current.servers, dokkimi: entry },
    }),
  );
}

function removeJsonEntry(configPath: string): void {
  const current = readConfig(configPath);
  if (!current?.servers.dokkimi) {
    return;
  }
  const { dokkimi: _removed, ...servers } = current.servers;
  replaceFile(configPath, json({ ...current.config, mcpServers: servers }));
}

/*
 * Codex's config.toml is edited as text, not parsed and re-serialized, which
 * would lose the user's comments and formatting: the entry is appended as a
 * block between marker comments, and uninstall removes just that block. Each
 * result is parsed before it's written, so a file we can't extend or clean up
 * that way is refused instead.
 */
const TOML_BLOCK =
  '# dokkimi\n[mcp_servers.dokkimi]\ncommand = "dokkimi"\nargs = ["mcp"]\n# /dokkimi\n';
// Also takes the blank line added before the block
const TOML_BLOCK_REGEX = /\n?^# dokkimi\n[\s\S]*?^# \/dokkimi$\n?/m;

/** Returns the dokkimi entry, or undefined. Throws if the TOML is invalid. */
function tomlEntry(text: string): unknown {
  let config: JsonObject;
  try {
    config = parseToml(text);
  } catch {
    // The parser's message quotes file contents
    throw new Error('is not valid TOML');
  }
  const servers = config.mcp_servers;
  return isObject(servers) ? servers.dokkimi : undefined;
}

function addTomlEntry(configPath: string): void {
  const text = readText(configPath, 'TOML');
  if (text === null) {
    createFile(configPath, TOML_BLOCK, 0o600);
    return;
  }
  if (tomlEntry(text)) {
    return;
  }
  const updated =
    text === ''
      ? TOML_BLOCK
      : text + (text.endsWith('\n') ? '\n' : '\n\n') + TOML_BLOCK;
  let added: unknown;
  try {
    added = tomlEntry(updated);
  } catch {
    // e.g. mcp_servers is an inline table, which can't be extended
    added = undefined;
  }
  if (!isObject(added) || added.command !== 'dokkimi') {
    throw new Error('has an "mcp_servers" value that dokkimi cannot add to');
  }
  replaceFile(configPath, updated);
}

function removeTomlEntry(configPath: string): void {
  const text = readText(configPath, 'TOML');
  if (text === null || !tomlEntry(text)) {
    return;
  }
  const updated = text.replace(TOML_BLOCK_REGEX, '');
  let removed: boolean;
  try {
    removed = updated !== text && !tomlEntry(updated);
  } catch {
    removed = false;
  }
  if (!removed) {
    throw new Error('has a dokkimi entry that dokkimi did not add');
  }
  replaceFile(configPath, updated);
}

const isToml = (config: McpConfig) => config.path.endsWith('.toml');

/** Adds the dokkimi entry, leaving an existing one (even customized) alone. */
export function addMcpEntry(config: McpConfig): void {
  if (isToml(config)) {
    addTomlEntry(config.path);
  } else {
    addJsonEntry(config.path, config.entry ?? MCP_ENTRY);
  }
}

export function removeMcpEntry(config: McpConfig): void {
  if (isToml(config)) {
    removeTomlEntry(config.path);
  } else {
    removeJsonEntry(config.path);
  }
}

/** Describes why dokkimi isn't registered in this file, or null if it is. */
export function getMcpConfigProblem(config: McpConfig): string | null {
  try {
    const registered = isToml(config)
      ? tomlEntry(readText(config.path, 'TOML') ?? '')
      : readConfig(config.path)?.servers.dokkimi;
    return registered ? null : `${config.path} has no dokkimi entry`;
  } catch (err) {
    return `${config.path} ${(err as Error).message}`;
  }
}
