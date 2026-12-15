import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('../lib/find-bin', () => ({ findDokkimiBin: jest.fn() }));

import { findDokkimiBin } from '../lib/find-bin';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { registerStop } from './stop';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-stop-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true });
});

/** Runs the tool with a CLI made of `script`. */
async function stop(script: string) {
  const bin = path.join(dir, 'cli.js');
  fs.writeFileSync(bin, script);
  (findDokkimiBin as jest.Mock).mockReturnValue(bin);
  const { server, call } = createMockServer();
  registerStop(server);
  return call('stop');
}

describe('stop', () => {
  it('runs `dokkimi stop --json` and returns its result', async () => {
    const result = await stop(
      `console.log(JSON.stringify({ success: true, args: process.argv.slice(2) }))`,
    );

    expect(result.isError).toBe(false);
    expect(parseContent(result)).toEqual({
      success: true,
      args: ['stop', '--json'],
    });
  });

  it('is an error when the stop failed', async () => {
    const result = await stop(
      `console.log(JSON.stringify({ success: false, error: 'Control Tower is not running' })); process.exitCode = 1;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe('Control Tower is not running');
  });

  it('is an error when the output is not JSON', async () => {
    const result = await stop(
      `console.log('Stopping...'); process.exitCode = 1;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe('Failed to parse stop output');
  });

  it('is an error when the CLI cannot be started', async () => {
    (findDokkimiBin as jest.Mock).mockReturnValue(path.join(dir, 'missing'));
    const { server, call } = createMockServer();
    registerStop(server);

    const result = await call('stop');

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/Failed to spawn dokkimi/);
  });
});
