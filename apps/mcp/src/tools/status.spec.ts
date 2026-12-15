import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('../lib/find-bin', () => ({ findDokkimiBin: jest.fn() }));

import { findDokkimiBin } from '../lib/find-bin';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { registerStatus } from './status';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-status-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true });
});

/** Runs the tool with a CLI made of `script`. */
async function status(script: string) {
  const bin = path.join(dir, 'cli.js');
  fs.writeFileSync(bin, script);
  (findDokkimiBin as jest.Mock).mockReturnValue(bin);
  const { server, call } = createMockServer();
  registerStatus(server);
  return call('status');
}

describe('status', () => {
  it('returns what `dokkimi status --json` printed', async () => {
    const result = await status(
      `console.log(JSON.stringify({ args: process.argv.slice(2), running: true, instances: [{ name: 'a', status: 'RUNNING' }] }))`,
    );

    expect(result.isError).toBeUndefined();
    expect(parseContent(result)).toEqual({
      args: ['status', '--json'],
      running: true,
      instances: [{ name: 'a', status: 'RUNNING' }],
    });
  });

  it('is an error when the output is not JSON', async () => {
    const result = await status(
      `console.error('Cannot connect to Docker'); process.exitCode = 1;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe('Failed to parse status output');
  });

  it('is an error when the CLI cannot be started', async () => {
    (findDokkimiBin as jest.Mock).mockReturnValue(path.join(dir, 'missing'));
    const { server, call } = createMockServer();
    registerStatus(server);

    const result = await call('status');

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/Failed to spawn dokkimi/);
  });
});
