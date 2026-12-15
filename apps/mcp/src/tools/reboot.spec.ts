import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('../lib/find-bin', () => ({ findDokkimiBin: jest.fn() }));

import { findDokkimiBin } from '../lib/find-bin';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { registerReboot } from './reboot';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-reboot-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true });
});

/** Runs the tool with a CLI made of `script`. */
async function reboot(script: string) {
  const bin = path.join(dir, 'cli.js');
  fs.writeFileSync(bin, script);
  (findDokkimiBin as jest.Mock).mockReturnValue(bin);
  const { server, call } = createMockServer();
  registerReboot(server);
  return call('reboot');
}

describe('reboot', () => {
  it('runs `dokkimi reboot` and returns its output', async () => {
    const result = await reboot(
      `console.log('args: ' + process.argv.slice(2).join(' ')); console.log('Dokkimi restarted');`,
    );

    expect(result.isError).toBe(false);
    expect(parseContent(result)).toEqual({
      success: true,
      output: 'args: reboot\nDokkimi restarted',
    });
  });

  it('is an error, with stderr, when the reboot failed', async () => {
    const result = await reboot(
      `console.log('Stopping Control Tower'); console.error('port 19001 in use'); process.exitCode = 1;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result)).toEqual({
      success: false,
      output: 'Stopping Control Tower\nport 19001 in use',
    });
  });

  it('is an error when the CLI cannot be started', async () => {
    (findDokkimiBin as jest.Mock).mockReturnValue(path.join(dir, 'missing'));
    const { server, call } = createMockServer();
    registerReboot(server);

    const result = await call('reboot');

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/Failed to spawn dokkimi/);
  });
});
