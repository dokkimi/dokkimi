import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('../lib/find-bin', () => ({ findDokkimiBin: jest.fn() }));

import { findDokkimiBin } from '../lib/find-bin';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { registerDoctor } from './doctor';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-doctor-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true });
});

/** Runs the tool with a CLI made of `script`. */
async function doctor(script: string) {
  const bin = path.join(dir, 'cli.js');
  fs.writeFileSync(bin, script);
  (findDokkimiBin as jest.Mock).mockReturnValue(bin);
  const { server, call } = createMockServer();
  registerDoctor(server);
  return call('doctor');
}

describe('doctor', () => {
  it('returns the checks from `dokkimi doctor --json`', async () => {
    const result = await doctor(
      `console.log(JSON.stringify({ args: process.argv.slice(2), checks: [{ name: 'docker', ok: true }] }))`,
    );

    expect(result.isError).toBe(false);
    expect(parseContent(result)).toEqual({
      args: ['doctor', '--json'],
      checks: [{ name: 'docker', ok: true }],
    });
  });

  it('is an error when a check failed', async () => {
    const result = await doctor(
      `console.log(JSON.stringify({ checks: [{ name: 'docker', ok: false }] })); process.exitCode = 1;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result).checks).toEqual([
      { name: 'docker', ok: false },
    ]);
  });

  it('is an error, with the exit code, when the output is not JSON', async () => {
    const result = await doctor(
      `console.log('Checking...'); process.exitCode = 2;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result)).toEqual({
      error: 'Failed to parse doctor output',
      exitCode: 2,
    });
  });
});
