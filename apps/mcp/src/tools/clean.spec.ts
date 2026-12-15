import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('../lib/find-bin', () => ({ findDokkimiBin: jest.fn() }));

import { findDokkimiBin } from '../lib/find-bin';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { registerClean } from './clean';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-clean-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true });
});

/** Runs the tool with a CLI made of `script`. */
async function clean(script: string) {
  const bin = path.join(dir, 'cli.js');
  fs.writeFileSync(bin, script);
  (findDokkimiBin as jest.Mock).mockReturnValue(bin);
  const { server, call } = createMockServer();
  registerClean(server);
  return call('clean');
}

describe('clean', () => {
  it('runs `dokkimi clean --force --json` and returns its result', async () => {
    const result = await clean(
      `console.log(JSON.stringify({ success: true, args: process.argv.slice(2), removed: 3 }))`,
    );

    expect(result.isError).toBe(false);
    expect(parseContent(result)).toEqual({
      success: true,
      args: ['clean', '--force', '--json'],
      removed: 3,
    });
  });

  it('is an error when the clean failed', async () => {
    const result = await clean(
      `console.log(JSON.stringify({ success: false, error: 'Docker is not running' })); process.exitCode = 1;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe('Docker is not running');
  });

  it('reports stderr when the CLI fails without JSON', async () => {
    const result = await clean(
      `console.error('permission denied on docker.sock'); process.exitCode = 1;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result)).toEqual({
      success: false,
      error: 'permission denied on docker.sock',
    });
  });

  it('is an error when the CLI cannot be started', async () => {
    (findDokkimiBin as jest.Mock).mockReturnValue(path.join(dir, 'missing'));
    const { server, call } = createMockServer();
    registerClean(server);

    const result = await call('clean');

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/Failed to spawn dokkimi/);
  });
});
