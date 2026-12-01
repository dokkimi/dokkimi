import * as fs from 'fs';
import * as path from 'path';

const mockHome = fs.mkdtempSync(
  path.join(
    jest.requireActual<typeof import('os')>('os').tmpdir(),
    'ct-token-',
  ),
);
jest.mock('os', () => ({
  ...jest.requireActual('os'),
  homedir: () => mockHome,
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const ct = require('./ct-token') as typeof import('./ct-token');

describe('Control Tower token', () => {
  afterEach(() => {
    delete process.env.DOKKIMI_CT_TOKEN;
    fs.rmSync(ct.CT_TOKEN_PATH, { force: true });
  });

  afterAll(() => fs.rmSync(mockHome, { recursive: true, force: true }));

  it('writes a new token to the file, readable only by its owner', () => {
    const token = ct.establishCtToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(ct.CT_TOKEN_PATH).toBe(path.join(mockHome, '.dokkimi', 'ct-token'));
    expect(fs.readFileSync(ct.CT_TOKEN_PATH, 'utf-8')).toBe(token);
    if (process.platform !== 'win32') {
      expect(fs.statSync(ct.CT_TOKEN_PATH).mode & 0o777).toBe(0o600);
    }
    expect(ct.readCtToken()).toBe(token);
    expect(ct.ctAuthHeaders()).toEqual({ Authorization: `Bearer ${token}` });
  });

  it('makes a different token each start', () => {
    expect(ct.establishCtToken()).not.toBe(ct.establishCtToken());
  });

  it('uses DOKKIMI_CT_TOKEN when set, and writes no file', () => {
    process.env.DOKKIMI_CT_TOKEN = 'from-env';
    expect(ct.establishCtToken()).toBe('from-env');
    expect(fs.existsSync(ct.CT_TOKEN_PATH)).toBe(false);
    expect(ct.readCtToken()).toBe('from-env');
  });

  it('prefers the variable to the file when reading', () => {
    ct.establishCtToken();
    process.env.DOKKIMI_CT_TOKEN = 'from-env';
    expect(ct.readCtToken()).toBe('from-env');
  });

  it('sends no header without a token', () => {
    expect(ct.readCtToken()).toBeUndefined();
    expect(ct.ctAuthHeaders()).toEqual({});
  });
});
