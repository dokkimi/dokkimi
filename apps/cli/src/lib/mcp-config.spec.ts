import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Wrapped so tests can inspect calls and make them fail (fs exports can't be
// spied on directly).
const mockRename = jest.fn();
const mockChown = jest.fn();
jest.mock('fs', () => {
  const actual = jest.requireActual('fs');
  return {
    ...actual,
    renameSync: (from: string, to: string) => mockRename(from, to),
    chownSync: (p: string, uid: number, gid: number) => mockChown(p, uid, gid),
  };
});

// Never the real home: the tests write the configs under it. (Setting HOME
// doesn't work: Jest's process.env is a copy that os.homedir() doesn't see.)
let mockHome = '/nonexistent-home';
jest.mock('os', () => ({
  ...jest.requireActual('os'),
  homedir: () => mockHome,
}));

import {
  addMcpEntry,
  getMcpConfigProblem,
  McpConfig,
  removeMcpEntry,
} from './mcp-config';

const ENTRY = { command: 'dokkimi', args: ['mcp'] };
const posixIt = process.platform === 'win32' ? it.skip : it;

let dir: string;
let file: string;

const write = (content: string) => fs.writeFileSync(file, content);
const read = () => JSON.parse(fs.readFileSync(file, 'utf-8'));
const mode = (p: string) => fs.statSync(p).mode & 0o777;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-mcp-config-'));
  mockHome = dir;
  file = path.join(dir, 'config.json');
  mockRename.mockReset();
  mockChown.mockReset();
  mockRename.mockImplementation(jest.requireActual('fs').renameSync);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const UNUSABLE: [string, string, string][] = [
  [
    'trailing comma',
    '{"keep":1,"mcpServers":{"gh":{"command":"g"},},}',
    'is not valid JSON',
  ],
  ['truncated file', '{"keep":1,"mcpSer', 'is not valid JSON'],
  ['comments', '{\n// note\n"keep":1}', 'is not valid JSON'],
  ['empty file', '', 'is not valid JSON'],
  ['top-level array', '[1]', 'is not a JSON object'],
  ['top-level null', 'null', 'is not a JSON object'],
  ['array mcpServers', '{"mcpServers":[1]}', 'that is not an object'],
  ['string mcpServers', '{"mcpServers":"x"}', 'that is not an object'],
];

describe('addMcpEntry', () => {
  it('creates a missing file and its directory', () => {
    file = path.join(dir, '.cursor', 'mcp.json');
    addMcpEntry({ path: file, dir });
    expect(read()).toEqual({ mcpServers: { dokkimi: ENTRY } });
    if (process.platform !== 'win32') {
      // It can come to hold the credentials of the user's other servers
      expect(mode(file)).toBe(0o600);
    }
  });

  it('adds the entry and keeps everything else', () => {
    write('{"keep":{"a":1},"mcpServers":{"gh":{"command":"g"}}}');
    addMcpEntry({ path: file, dir });
    expect(read()).toEqual({
      keep: { a: 1 },
      mcpServers: { gh: { command: 'g' }, dokkimi: ENTRY },
    });
  });

  it.each(['{"keep":1}', '{"keep":1,"mcpServers":null}'])(
    'adds mcpServers when absent: %s',
    (content) => {
      write(content);
      addMcpEntry({ path: file, dir });
      expect(read()).toEqual({ keep: 1, mcpServers: { dokkimi: ENTRY } });
    },
  );

  it('accepts a file with a BOM', () => {
    write('\uFEFF{"keep":1}');
    addMcpEntry({ path: file, dir });
    expect(read()).toEqual({ keep: 1, mcpServers: { dokkimi: ENTRY } });
  });

  it('does not write when an entry exists, even a customized one', () => {
    const content = '{"mcpServers":{"dokkimi":{"command":"/opt/dokkimi"}}}';
    write(content);
    addMcpEntry({ path: file, dir });
    expect(fs.readFileSync(file, 'utf-8')).toBe(content);
    expect(mockRename).not.toHaveBeenCalled();
  });

  it.each(UNUSABLE)('leaves the file untouched: %s', (_name, content, msg) => {
    write(content);
    expect(() => addMcpEntry({ path: file, dir })).toThrow(msg);
    expect(fs.readFileSync(file, 'utf-8')).toBe(content);
  });

  it('does not quote file contents in the error', () => {
    write('{"token":"s3cret",}');
    expect(() => addMcpEntry({ path: file, dir })).toThrow(
      /^is not valid JSON$/,
    );
  });

  it('leaves the file untouched and cleans up when the rename fails', () => {
    write('{"keep":1}');
    mockRename.mockImplementation(() => {
      throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    });
    expect(() => addMcpEntry({ path: file, dir })).toThrow(
      'could not be updated (EBUSY)',
    );
    expect(fs.readFileSync(file, 'utf-8')).toBe('{"keep":1}');
    expect(fs.readdirSync(dir)).toEqual(['config.json']);
  });

  posixIt.each([0o600, 0o644, 0o664])('keeps file mode %o', (fileMode) => {
    write('{"keep":1}');
    fs.chmodSync(file, fileMode);
    addMcpEntry({ path: file, dir });
    expect(read().mcpServers.dokkimi).toEqual(ENTRY);
    expect(mode(file)).toBe(fileMode);
  });

  it('gives the replacement the original owner', () => {
    write('{"keep":1}');
    const { uid, gid } = fs.statSync(file);
    addMcpEntry({ path: file, dir });
    expect(mockChown).toHaveBeenCalledWith(
      expect.stringMatching(/\.tmp$/),
      uid,
      gid,
    );
  });

  it('leaves the file untouched when the owner cannot be kept', () => {
    write('{"keep":1}');
    mockChown.mockImplementation(() => {
      throw Object.assign(new Error('denied'), { code: 'EPERM' });
    });
    expect(() => addMcpEntry({ path: file, dir })).toThrow(
      'could not be updated (EPERM)',
    );
    expect(fs.readFileSync(file, 'utf-8')).toBe('{"keep":1}');
    expect(fs.readdirSync(dir)).toEqual(['config.json']);
  });

  it('does not treat a read failure as a missing file', () => {
    fs.mkdirSync(file);
    expect(() => addMcpEntry({ path: file, dir })).toThrow(
      'could not be read (EISDIR)',
    );
  });

  it('leaves invalid UTF-8 untouched', () => {
    const bytes = Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]);
    fs.writeFileSync(file, bytes);
    expect(() => addMcpEntry({ path: file, dir })).toThrow('is not valid JSON');
    expect(fs.readFileSync(file).equals(bytes)).toBe(true);
  });

  it('leaves a hard-linked file untouched', () => {
    write('{"keep":1}');
    fs.linkSync(file, path.join(dir, 'other.json'));
    expect(() => addMcpEntry({ path: file, dir })).toThrow(
      '(hard-linked file)',
    );
    expect(fs.readFileSync(file, 'utf-8')).toBe('{"keep":1}');
  });

  // root can write to read-only files
  (process.getuid?.() === 0 ? it.skip : it)(
    'leaves a read-only file untouched',
    () => {
      write('{"keep":1}');
      fs.chmodSync(file, 0o444);
      expect(() => addMcpEntry({ path: file, dir })).toThrow(
        'could not be updated',
      );
      expect(fs.readFileSync(file, 'utf-8')).toBe('{"keep":1}');
    },
  );

  posixIt('updates the target of a symlink and keeps the link', () => {
    const target = path.join(dir, 'dotfiles.json');
    fs.writeFileSync(target, '{"keep":1}');
    fs.symlinkSync(target, file);
    addMcpEntry({ path: file, dir });
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(target, 'utf-8'))).toEqual({
      keep: 1,
      mcpServers: { dokkimi: ENTRY },
    });
  });

  posixIt('does not replace a dangling symlink', () => {
    fs.symlinkSync(path.join(dir, 'missing.json'), file);
    expect(() => addMcpEntry({ path: file, dir })).toThrow(
      'could not be created (EEXIST)',
    );
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
  });
});

describe('removeMcpEntry', () => {
  it('removes only the dokkimi entry', () => {
    write('{"keep":1,"mcpServers":{"gh":{"command":"g"},"dokkimi":{"a":1}}}');
    removeMcpEntry({ path: file, dir });
    expect(read()).toEqual({ keep: 1, mcpServers: { gh: { command: 'g' } } });
  });

  it('does nothing when the file is missing', () => {
    removeMcpEntry({ path: file, dir });
    expect(fs.existsSync(file)).toBe(false);
  });

  it('does not write when there is no entry', () => {
    write('{"keep":1}');
    removeMcpEntry({ path: file, dir });
    expect(fs.readFileSync(file, 'utf-8')).toBe('{"keep":1}');
  });

  it.each(UNUSABLE)('leaves the file untouched: %s', (_name, content, msg) => {
    write(content);
    expect(() => removeMcpEntry({ path: file, dir })).toThrow(msg);
    expect(fs.readFileSync(file, 'utf-8')).toBe(content);
  });
});

describe('getMcpConfigProblem', () => {
  it('returns null when registered', () => {
    addMcpEntry({ path: file, dir });
    expect(getMcpConfigProblem({ path: file, dir })).toBeNull();
  });

  it('reports a missing entry', () => {
    expect(getMcpConfigProblem({ path: file, dir })).toBe(
      `${file} has no dokkimi entry`,
    );
    write('{"keep":1}');
    expect(getMcpConfigProblem({ path: file, dir })).toBe(
      `${file} has no dokkimi entry`,
    );
  });

  it('reports an unusable file', () => {
    write('{,}');
    expect(getMcpConfigProblem({ path: file, dir })).toBe(
      `${file} is not valid JSON`,
    );
  });
});

describe('MCP_CONFIGS', () => {
  const ENV_VARS = [
    'CLAUDE_CONFIG_DIR',
    'CODEX_HOME',
    'GEMINI_CLI_HOME',
    'COPILOT_HOME',
  ];
  const saved = ENV_VARS.map((v) => process.env[v]);

  afterEach(() => {
    ENV_VARS.forEach((v, i) => {
      if (saved[i] === undefined) {
        delete process.env[v];
      } else {
        process.env[v] = saved[i];
      }
    });
  });

  // The paths are resolved when the module loads
  const load = (env: Record<string, string>) => {
    for (const v of ENV_VARS) {
      delete process.env[v];
    }
    Object.assign(process.env, env);
    let mod!: typeof import('./mcp-config');
    jest.isolateModules(() => {
      mod = jest.requireActual('./mcp-config');
    });
    for (const config of mod.MCP_CONFIGS) {
      expect(config.path.startsWith(dir) || config.path.startsWith('/x/')).toBe(
        true,
      );
    }
    return mod;
  };
  const installed = (mod: typeof import('./mcp-config')) =>
    mod.installedMcpConfigs().map((c) => c.path);

  posixIt('uses the default dirs', () => {
    const mod = load({});
    expect(mod.MCP_CONFIGS.map((c) => c.path)).toEqual([
      path.join(dir, '.claude.json'),
      path.join(dir, '.cursor', 'mcp.json'),
      path.join(dir, '.codex', 'config.toml'),
      path.join(dir, '.gemini', 'settings.json'),
      path.join(dir, '.copilot', 'mcp-config.json'),
    ]);
  });

  posixIt('uses the env var overrides', () => {
    const mod = load({
      CODEX_HOME: '/x/codex',
      GEMINI_CLI_HOME: '/x/gemini-home',
      COPILOT_HOME: '/x/copilot',
    });
    expect(mod.MCP_CONFIGS.slice(2).map((c) => c.path)).toEqual([
      '/x/codex/config.toml',
      '/x/gemini-home/.gemini/settings.json',
      '/x/copilot/mcp-config.json',
    ]);
  });

  posixIt('registers with a tool only when its config dir exists', () => {
    let mod = load({});
    expect(installed(mod)).toEqual([]);

    // Claude Code is detected by ~/.claude, though its MCP file is ~/.claude.json
    fs.mkdirSync(path.join(dir, '.claude'));
    fs.mkdirSync(path.join(dir, '.gemini'));
    const copilotDir = path.join(dir, 'copilot-home');
    fs.mkdirSync(copilotDir);
    mod = load({ COPILOT_HOME: copilotDir });
    expect(installed(mod)).toEqual([
      path.join(dir, '.claude.json'),
      path.join(dir, '.gemini', 'settings.json'),
      path.join(copilotDir, 'mcp-config.json'),
    ]);
  });

  posixIt('keeps Claude Code config in CLAUDE_CONFIG_DIR when set', () => {
    const claudeDir = path.join(dir, 'claude-config');
    fs.mkdirSync(claudeDir);
    const mod = load({ CLAUDE_CONFIG_DIR: claudeDir });
    expect(mod.MCP_CONFIGS[0]).toEqual({
      path: path.join(claudeDir, '.claude.json'),
      dir: claudeDir,
    });
    expect(installed(mod)).toEqual([path.join(claudeDir, '.claude.json')]);
  });

  posixIt('gives Copilot a stdio entry and Gemini the plain one', () => {
    fs.mkdirSync(path.join(dir, '.gemini'));
    fs.mkdirSync(path.join(dir, '.copilot'));
    const mod = load({});
    for (const config of mod.installedMcpConfigs()) {
      mod.addMcpEntry(config);
    }
    const servers = (p: string) =>
      JSON.parse(fs.readFileSync(path.join(dir, p), 'utf-8')).mcpServers;
    expect(servers('.copilot/mcp-config.json')).toEqual({
      dokkimi: { type: 'stdio', ...ENTRY },
    });
    expect(servers('.gemini/settings.json')).toEqual({ dokkimi: ENTRY });
  });
});

describe('Codex config.toml', () => {
  const BLOCK =
    '# dokkimi\n[mcp_servers.dokkimi]\ncommand = "dokkimi"\nargs = ["mcp"]\n# /dokkimi\n';
  const USER = [
    '# my settings',
    'model = "o3" # inline comment',
    '',
    '[mcp_servers.gh]',
    'command = "gh"  # keep this spacing',
    'args = [ "mcp" ]',
    '',
  ].join('\n');
  let toml: McpConfig;
  const text = () => fs.readFileSync(toml.path, 'utf-8');

  beforeEach(() => {
    toml = { path: path.join(dir, 'config.toml'), dir };
  });

  it('creates a missing file', () => {
    addMcpEntry(toml);
    expect(text()).toBe(BLOCK);
    if (process.platform !== 'win32') {
      expect(mode(toml.path)).toBe(0o600);
    }
    expect(getMcpConfigProblem(toml)).toBeNull();
  });

  it('appends the block and keeps the rest byte for byte', () => {
    fs.writeFileSync(toml.path, USER);
    addMcpEntry(toml);
    expect(text()).toBe(USER + '\n' + BLOCK);
  });

  it('adds a newline to a file without a trailing one', () => {
    fs.writeFileSync(toml.path, 'model = "o3"');
    addMcpEntry(toml);
    expect(text()).toBe('model = "o3"\n\n' + BLOCK);
  });

  it('is idempotent', () => {
    fs.writeFileSync(toml.path, USER);
    addMcpEntry(toml);
    mockRename.mockClear();
    addMcpEntry(toml);
    expect(text()).toBe(USER + '\n' + BLOCK);
    expect(mockRename).not.toHaveBeenCalled();
  });

  it.each([
    '[mcp_servers.dokkimi]\ncommand = "/opt/dokkimi"\n',
    'mcp_servers = { dokkimi = { command = "x" } }\n',
  ])('leaves an existing entry alone: %j', (content) => {
    fs.writeFileSync(toml.path, content);
    addMcpEntry(toml);
    expect(text()).toBe(content);
    expect(mockRename).not.toHaveBeenCalled();
    expect(getMcpConfigProblem(toml)).toBeNull();
  });

  it.each([
    ['invalid TOML', 'model = \n', 'is not valid TOML'],
    ['duplicate key', 'a = 1\na = 2\n', 'is not valid TOML'],
    [
      'inline mcp_servers table',
      'mcp_servers = { gh = { command = "gh" } }\n',
      'that dokkimi cannot add to',
    ],
    [
      'non-table mcp_servers',
      'mcp_servers = 1\n',
      'that dokkimi cannot add to',
    ],
  ])('leaves the file untouched: %s', (_name, content, msg) => {
    fs.writeFileSync(toml.path, content);
    expect(() => addMcpEntry(toml)).toThrow(msg);
    expect(text()).toBe(content);
  });

  it('does not quote file contents in the error', () => {
    fs.writeFileSync(toml.path, 'token = "s3cret\n');
    expect(() => addMcpEntry(toml)).toThrow(/^is not valid TOML$/);
  });

  it('uninstall removes the block and leaves the rest byte for byte', () => {
    fs.writeFileSync(toml.path, USER);
    addMcpEntry(toml);
    fs.appendFileSync(toml.path, '\n[later]\nkey = 1\n');
    removeMcpEntry(toml);
    expect(text()).toBe(USER + '\n[later]\nkey = 1\n');
    expect(getMcpConfigProblem(toml)).toBe(`${toml.path} has no dokkimi entry`);
  });

  it('uninstall refuses an entry dokkimi did not add', () => {
    const content = USER + '\n[mcp_servers.dokkimi]\ncommand = "dokkimi"\n';
    fs.writeFileSync(toml.path, content);
    expect(() => removeMcpEntry(toml)).toThrow(
      'has a dokkimi entry that dokkimi did not add',
    );
    expect(text()).toBe(content);
  });

  it('uninstall does nothing without an entry or a file', () => {
    removeMcpEntry(toml);
    expect(fs.existsSync(toml.path)).toBe(false);
    fs.writeFileSync(toml.path, USER);
    removeMcpEntry(toml);
    expect(text()).toBe(USER);
    expect(mockRename).not.toHaveBeenCalled();
  });

  it('doctor reports a missing entry and an invalid file', () => {
    expect(getMcpConfigProblem(toml)).toBe(`${toml.path} has no dokkimi entry`);
    fs.writeFileSync(toml.path, '[[');
    expect(getMcpConfigProblem(toml)).toBe(`${toml.path} is not valid TOML`);
  });
});
