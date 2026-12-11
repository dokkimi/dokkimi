import * as path from 'path';

// ---------------------------------------------------------------------------
// Mocks — must be declared before import so Jest hoists them
// ---------------------------------------------------------------------------

const mockFs: Record<string, string> = {};
const mockExistsSync = jest.fn((p: string) => p in mockFs);
const readMockFile = (p: string) => {
  if (p in mockFs) {
    return mockFs[p];
  }
  throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
};
const mockReadFileSync = jest.fn(readMockFile);
const mockWriteFileSync = jest.fn(
  (p: string, content: string, _encoding?: string) => {
    mockFs[p] = content;
  },
);
const mockMkdirSync = jest.fn();
// The user's own files (CLAUDE.md, Copilot) are written through safe-write
const mockSafeWrite = jest.fn((p: string, content: string) => {
  mockFs[p] = content;
});
jest.mock('./safe-write', () => ({
  createFile: (p: string, c: string) => mockSafeWrite(p, c),
  replaceFile: (p: string, c: string) => mockSafeWrite(p, c),
}));
const mockStatSync = jest.fn();

jest.mock('fs', () => ({
  existsSync: (...args: unknown[]) => mockExistsSync(args[0] as string),
  readFileSync: (...args: unknown[]) => mockReadFileSync(args[0] as string),
  writeFileSync: (...args: unknown[]) =>
    mockWriteFileSync(args[0] as string, args[1] as string, args[2] as string),
  mkdirSync: (...args: unknown[]) =>
    mockMkdirSync(args[0] as string, args[1] as object),
  statSync: (...args: unknown[]) => mockStatSync(args[0] as string),
}));

jest.mock('os', () => ({
  homedir: () => '/mock-home',
}));

const mockConfig = { DOKKIMI_VERSION: '1.2.3' };
jest.mock('@dokkimi/config', () => mockConfig);

jest.mock('./mcp-config', () => ({
  CLAUDE_DIR: '/mock-home/.claude',
  CODEX_DIR: '/mock-home/.codex',
  GEMINI_DIR: '/mock-home/.gemini',
  COPILOT_DIR: '/mock-home/.copilot',
  installedMcpConfigs: () => [
    { path: '/mock-home/.claude.json' },
    { path: '/mock-home/.cursor/mcp.json' },
  ],
  addMcpEntry: jest.fn(),
}));

import { addMcpEntry } from './mcp-config';
import { registerLlmContext } from './llm-context-register';

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const DOKKIMI_DIR = path.join('/mock-home', '.dokkimi');
const INSTRUCTIONS_PATH = path.join(DOKKIMI_DIR, 'dokkimi-instructions.md');
const VERSION_PATH = path.join(DOKKIMI_DIR, '.version');
const CLAUDE_MD_PATH = path.join('/mock-home', '.claude', 'CLAUDE.md');
const CODEX_DIR = path.join('/mock-home', '.codex');
const GEMINI_DIR = path.join('/mock-home', '.gemini');
const COPILOT_DIR = path.join('/mock-home', '.copilot');
const CODEX_PATH = path.join(CODEX_DIR, 'AGENTS.md');
const GEMINI_PATH = path.join(GEMINI_DIR, 'GEMINI.md');
const COPILOT_PATH = path.join(COPILOT_DIR, 'copilot-instructions.md');
// existsSync is answered from mockFs, so a key marks a dir as existing
const CLAUDE_DIR = path.join('/mock-home', '.claude');
const installTools = () => {
  for (const dir of [CODEX_DIR, GEMINI_DIR, COPILOT_DIR]) {
    mockFs[dir] = '';
  }
};

// The source instructions file that readInstructionsSource reads via __dirname
// __dirname at runtime points to the dist/lib dir, so the source is at ../dokkimi-instructions.md
const INSTRUCTIONS_SOURCE = path.resolve(
  __dirname,
  '..',
  'dokkimi-instructions.md',
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clearMockFs(): void {
  for (const key of Object.keys(mockFs)) {
    delete mockFs[key];
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('registerLlmContext', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockReadFileSync.mockImplementation(readMockFile);
    clearMockFs();
    // Claude Code is installed unless a test says otherwise
    mockFs[CLAUDE_DIR] = '';
    mockConfig.DOKKIMI_VERSION = '1.2.3';
  });

  it('skips CLAUDE.md when Claude Code is not installed', () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Dokkimi Instructions\nTest content';
    delete mockFs[CLAUDE_DIR];

    registerLlmContext();

    expect(mockFs[CLAUDE_MD_PATH]).toBeUndefined();
  });

  it('does nothing when instructions source is missing', () => {
    // No instructions source file in mockFs -> readInstructionsSource returns null
    registerLlmContext();

    // No files should have been written
    expect(mockWriteFileSync).not.toHaveBeenCalled();
  });

  it('creates all LLM context files on first run (no cached version)', () => {
    // Provide the source instructions
    mockFs[INSTRUCTIONS_SOURCE] = '# Dokkimi Instructions\nTest content';
    installTools();

    registerLlmContext();

    // Should write the instructions file
    expect(mockWriteFileSync).toHaveBeenCalledWith(
      INSTRUCTIONS_PATH,
      expect.stringContaining('Dokkimi Instructions'),
      'utf-8',
    );

    // Should write the version cache
    expect(mockWriteFileSync).toHaveBeenCalledWith(
      VERSION_PATH,
      '1.2.3',
      'utf-8',
    );

    // Should write CLAUDE.md (via upsertSection)
    expect(mockFs[CLAUDE_MD_PATH]).toContain('<!-- dokkimi -->');

    // Should write Codex, Gemini and Copilot instructions
    for (const p of [CODEX_PATH, GEMINI_PATH, COPILOT_PATH]) {
      expect(mockFs[p]).toContain('<!-- dokkimi -->');
    }
  });

  it.each(['1.2.3', '1.0.0'])(
    'skips the instructions of tools that are not installed (stored version %s)',
    (storedVersion) => {
      mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
      mockFs[VERSION_PATH] = storedVersion;
      mockFs[GEMINI_DIR] = '';

      registerLlmContext();

      expect(mockFs[GEMINI_PATH]).toContain('<!-- dokkimi -->');
      expect(mockFs[CLAUDE_MD_PATH]).toContain('<!-- dokkimi -->');
      const written = mockSafeWrite.mock.calls.map((c) => c[0]);
      expect(written).not.toContain(CODEX_PATH);
      expect(written).not.toContain(COPILOT_PATH);
    },
  );

  it("adds the section to the user's AGENTS.md and keeps the rest", () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
    installTools();
    mockFs[CODEX_PATH] = '# My agents rules\n';

    registerLlmContext();

    expect(mockFs[CODEX_PATH]).toMatch(
      /^# My agents rules\n\n<!-- dokkimi -->\n# Dokkimi\n[\s\S]*<!-- dokkimi -->\n$/,
    );
  });

  it('creates/updates Claude CLAUDE.md with Dokkimi section', () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';

    registerLlmContext();

    const claudeCall = mockSafeWrite.mock.calls.find(
      (c) => c[0] === CLAUDE_MD_PATH,
    );
    expect(claudeCall).toBeDefined();
    const content = claudeCall![1] as string;
    expect(content).toContain('<!-- dokkimi -->');
    expect(content).toContain('# Dokkimi');
    expect(content).toContain('dokkimi-instructions.md');
  });

  it('creates Copilot instructions file', () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
    installTools();

    registerLlmContext();

    const copilotCall = mockSafeWrite.mock.calls.find(
      (c) => c[0] === COPILOT_PATH,
    );
    expect(copilotCall).toBeDefined();
    const content = copilotCall![1] as string;
    expect(content).toContain('<!-- dokkimi -->');
    expect(content).toContain('dokkimi-instructions.md');
  });

  it('skips full registration when version matches cache', () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
    mockFs[VERSION_PATH] = '1.2.3';
    // Mark all target files as existing with proper content
    mockFs[INSTRUCTIONS_PATH] = '# existing instructions';
    mockFs[CLAUDE_MD_PATH] =
      'existing\n\n<!-- dokkimi -->\n# Dokkimi\nhint\n<!-- dokkimi -->\n';
    mockFs[COPILOT_PATH] =
      '<!-- dokkimi -->\n# Dokkimi\nhint\n<!-- dokkimi -->\n';

    registerLlmContext();

    // Should NOT write the version cache again (version matches)
    const versionWrites = mockWriteFileSync.mock.calls.filter(
      (c) => c[0] === VERSION_PATH,
    );
    expect(versionWrites).toHaveLength(0);
  });

  it('updates when version is newer than cache', () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Updated Instructions v2';
    mockFs[VERSION_PATH] = '1.0.0';
    mockConfig.DOKKIMI_VERSION = '1.2.3';

    registerLlmContext();

    // Should write updated instructions
    expect(mockWriteFileSync).toHaveBeenCalledWith(
      INSTRUCTIONS_PATH,
      expect.stringContaining('Updated Instructions v2'),
      'utf-8',
    );

    // Should write new version
    expect(mockWriteFileSync).toHaveBeenCalledWith(
      VERSION_PATH,
      '1.2.3',
      'utf-8',
    );

    // Should update all LLM context files (full register)
    expect(mockFs[CLAUDE_MD_PATH]).toContain('<!-- dokkimi -->');
  });

  it('ensures missing files are created even when version matches', () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
    mockFs[VERSION_PATH] = '1.2.3'; // Version matches — triggers ensureMissing path
    installTools();

    // Instructions file doesn't exist — should be created
    // Claude MD doesn't exist — should be created
    // Cursor doesn't exist — should be created
    // Copilot doesn't exist — should be created

    registerLlmContext();

    // Should write the missing instructions file
    expect(mockWriteFileSync).toHaveBeenCalledWith(
      INSTRUCTIONS_PATH,
      expect.stringContaining('Instructions'),
      'utf-8',
    );

    // Should write CLAUDE.md
    expect(mockFs[CLAUDE_MD_PATH]).toContain('<!-- dokkimi -->');

    // Should write Copilot
    expect(mockFs[COPILOT_PATH]).toContain('<!-- dokkimi -->');
  });

  it('replaces existing Dokkimi section in Claude CLAUDE.md on full register', () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
    // Existing CLAUDE.md with old Dokkimi section
    mockFs[CLAUDE_MD_PATH] =
      '# My Config\n\n<!-- dokkimi -->\nOLD CONTENT\n<!-- dokkimi -->\n\n# Other';

    registerLlmContext();

    const claudeCall = mockSafeWrite.mock.calls.find(
      (c) => c[0] === CLAUDE_MD_PATH,
    );
    expect(claudeCall).toBeDefined();
    const content = claudeCall![1] as string;
    // Old content replaced
    expect(content).not.toContain('OLD CONTENT');
    // New Dokkimi section present
    expect(content).toContain('# Dokkimi');
    // Other content preserved
    expect(content).toContain('# My Config');
    expect(content).toContain('# Other');
  });

  // Before, a CLAUDE.md that couldn't be read was replaced by the section
  it("leaves a CLAUDE.md it can't read alone", () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
    mockReadFileSync.mockImplementation((p: string) => {
      if (p === CLAUDE_MD_PATH) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
      if (p in mockFs) {
        return mockFs[p];
      }
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });

    registerLlmContext();

    const written = [
      ...mockSafeWrite.mock.calls,
      ...mockWriteFileSync.mock.calls,
    ];
    expect(written.map((c) => c[0])).not.toContain(CLAUDE_MD_PATH);
  });

  it('handles missing home directory gracefully', () => {
    mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
    // Make mkdirSync throw for the first call
    mockMkdirSync.mockImplementationOnce(() => {
      throw new Error('EACCES');
    });

    // Should not throw — errors are silently caught
    expect(() => registerLlmContext()).not.toThrow();
  });

  describe('MCP registration', () => {
    const mockAddMcpEntry = addMcpEntry as jest.Mock;
    const originalIsTTY = process.stderr.isTTY;
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
      mockFs[INSTRUCTIONS_SOURCE] = '# Instructions';
      mockAddMcpEntry.mockReset();
      mockStatSync.mockReset();
      mockStatSync.mockImplementation(() => {
        throw new Error('ENOENT');
      });
      process.stderr.isTTY = true;
      errorSpy = jest.spyOn(console, 'error').mockImplementation();
    });

    afterEach(() => {
      process.stderr.isTTY = originalIsTTY;
      errorSpy.mockRestore();
    });

    const failFirst = () =>
      mockAddMcpEntry.mockImplementationOnce(() => {
        throw new Error('is not valid JSON');
      });

    it.each(['1.2.3', '1.0.0'])(
      'registers in every installed tool config (stored version %s)',
      (storedVersion) => {
        mockFs[VERSION_PATH] = storedVersion;
        registerLlmContext();
        expect(mockAddMcpEntry.mock.calls.map((c) => c[0].path)).toEqual([
          '/mock-home/.claude.json',
          '/mock-home/.cursor/mcp.json',
        ]);
        expect(errorSpy).not.toHaveBeenCalled();
      },
    );

    it('warns about an unusable file and still registers in the next', () => {
      failFirst();
      registerLlmContext();
      expect(mockAddMcpEntry).toHaveBeenCalledTimes(2);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('/mock-home/.claude.json is not valid JSON'),
      );
      expect(mockFs[path.join(DOKKIMI_DIR, '.mcp-warned')]).toBeDefined();
    });

    it('does not repeat the warning within a day', () => {
      mockStatSync.mockReturnValue({ mtimeMs: Date.now() - 60_000 });
      failFirst();
      registerLlmContext();
      expect(errorSpy).not.toHaveBeenCalled();
    });

    it('warns again after a day', () => {
      mockStatSync.mockReturnValue({ mtimeMs: Date.now() - 25 * 3_600_000 });
      failFirst();
      registerLlmContext();
      expect(errorSpy).toHaveBeenCalled();
    });

    it('stays silent, without using up the warning, when not a terminal', () => {
      process.stderr.isTTY = false;
      failFirst();
      registerLlmContext();
      expect(errorSpy).not.toHaveBeenCalled();
      expect(mockWriteFileSync).not.toHaveBeenCalledWith(
        path.join(DOKKIMI_DIR, '.mcp-warned'),
        expect.anything(),
        expect.anything(),
      );
    });
  });
});
