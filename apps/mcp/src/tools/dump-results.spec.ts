import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('../lib/find-bin', () => ({ findDokkimiBin: jest.fn() }));
jest.mock('../lib/ct-client');
jest.mock('../lib/dokkimi-dir', () => ({
  findDokkimiDir: () => '/project/.dokkimi',
}));

import { findDokkimiBin } from '../lib/find-bin';
import { ctFetch } from '../lib/ct-client';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { registerDumpResults } from './dump-results';

const mockCtFetch = ctFetch as jest.Mock;

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-dump-'));
  mockCtFetch.mockReset();
  mockCtFetch.mockResolvedValue([
    { runId: 'r3', status: 'FAILED' },
    { runId: 'r2', status: 'COMPLETED' },
  ]);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true });
});

/** Runs the tool with a CLI that saves its arguments, then runs `script`. */
async function dump(script: string, params: Record<string, unknown> = {}) {
  const bin = path.join(dir, 'cli.js');
  fs.writeFileSync(
    bin,
    `require('fs').writeFileSync(${JSON.stringify(path.join(dir, 'args.json'))}, JSON.stringify(process.argv.slice(2)));\n${script}`,
  );
  (findDokkimiBin as jest.Mock).mockReturnValue(bin);
  const { server, call } = createMockServer();
  registerDumpResults(server);
  return call('dump_results', params);
}

const args = () =>
  JSON.parse(fs.readFileSync(path.join(dir, 'args.json'), 'utf-8'));

const written = `console.log('Dump written to /project/.dokkimi/runs/dump.json');`;

describe('dump_results', () => {
  it('returns where the dump was written', async () => {
    const result = await dump(written);

    expect(result.isError).toBeUndefined();
    expect(parseContent(result)).toEqual({
      filePath: '/project/.dokkimi/runs/dump.json',
    });
    expect(args()).toEqual(['dump']);
  });

  it('passes the target and --failed', async () => {
    await dump(written, {
      target: 'definitions/orders.yaml',
      failedOnly: true,
    });

    expect(args()).toEqual(['dump', 'definitions/orders.yaml', '--failed']);
  });

  it('dumps an earlier run by its place in the history', async () => {
    await dump(written, { runIndex: 2 });

    expect(args()).toEqual(['dump', '--run', 'r2']);
  });

  it('is an error when the history has no run at that place', async () => {
    const result = await dump(written, { runIndex: 3 });

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toBe(
      'Run index 3 not found. Only 2 run(s) available.',
    );
    expect(fs.existsSync(path.join(dir, 'args.json'))).toBe(false);
  });

  // Before, the error escaped the handler and came back as plain text
  it('is a JSON error, and dumps nothing, when the history cannot be read', async () => {
    mockCtFetch.mockRejectedValue(new Error('Control Tower returned 500'));

    const result = await dump(written, { runIndex: 2 });

    expect(result.isError).toBe(true);
    expect(parseContent(result)).toEqual({
      error: 'Control Tower returned 500',
    });
    expect(fs.existsSync(path.join(dir, 'args.json'))).toBe(false);
  });

  it('is an error, with stderr, when the dump failed', async () => {
    const result = await dump(
      `console.error('No run found for this project'); process.exitCode = 1;`,
    );

    expect(result.isError).toBe(true);
    expect(parseContent(result)).toEqual({
      filePath: null,
      error: 'No run found for this project',
    });
  });
});
