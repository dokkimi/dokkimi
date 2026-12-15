import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Settings are saved under the home directory, read once when loaded
jest.mock('os', () => {
  const actual = jest.requireActual('os');
  const home = jest
    .requireActual('fs')
    .mkdtempSync(jest.requireActual('path').join(actual.tmpdir(), 'mcp-home-'));
  return { ...actual, homedir: () => home };
});

import { createMockServer, parseContent } from './__helpers__/mock-server';
import { registerGetConfig, registerSetConfig } from './config';

const prefsFile = path.join(os.homedir(), '.dokkimi', 'config.json');
let project: string;
let doNotTrack: string | undefined;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-config-'));
  fs.mkdirSync(path.join(project, '.dokkimi'));
  jest.spyOn(process, 'cwd').mockReturnValue(project);
  doNotTrack = process.env.DO_NOT_TRACK;
  delete process.env.DO_NOT_TRACK;
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(project, { recursive: true });
  fs.rmSync(path.join(os.homedir(), '.dokkimi'), {
    recursive: true,
    force: true,
  });
  if (doNotTrack !== undefined) {
    process.env.DO_NOT_TRACK = doNotTrack;
  }
});

afterAll(() => {
  fs.rmSync(os.homedir(), { recursive: true, force: true });
});

function tools() {
  const { server, call } = createMockServer();
  registerGetConfig(server);
  registerSetConfig(server);
  return call;
}

const saved = () => JSON.parse(fs.readFileSync(prefsFile, 'utf-8'));

describe('get_config', () => {
  it('shows the defaults when nothing is saved', async () => {
    const data = parseContent(await tools()('get_config'));

    expect(data).toEqual({
      projectPath: project,
      maxConcurrentTests: { value: 6, default: 6, source: 'default' },
      maxBootingTests: { value: 2, default: 2, source: 'default' },
      maxRunHistory: { value: 2, default: 2, source: 'default' },
      telemetry: { value: true, default: true, source: 'default' },
    });
  });

  it('shows telemetry off when DO_NOT_TRACK is set', async () => {
    process.env.DO_NOT_TRACK = '1';

    const data = parseContent(await tools()('get_config'));

    expect(data.telemetry.value).toBe(false);
  });
});

describe('set_config', () => {
  it('saves to the project by default, and the project wins over global', async () => {
    const call = tools();
    await call('set_config', {
      key: 'maxConcurrentTests',
      value: 3,
      scope: 'global',
    });

    const result = await call('set_config', {
      key: 'maxConcurrentTests',
      value: 10,
    });

    expect(result.isError).toBeUndefined();
    expect(parseContent(result)).toMatchObject({
      success: true,
      scope: 'project',
    });
    expect(parseContent(await call('get_config')).maxConcurrentTests).toEqual({
      value: 10,
      default: 6,
      source: 'project',
    });
    expect(saved()).toEqual({
      concurrency: { maxConcurrentTests: 3 },
      projects: { [project]: { concurrency: { maxConcurrentTests: 10 } } },
    });
  });

  it.each([
    ['maxBootingTests', 4, 'global'],
    ['maxRunHistory', 5, 'project'],
  ])('saves %s', async (key, value, scope) => {
    const call = tools();

    await call('set_config', { key, value, scope });

    expect(parseContent(await call('get_config'))[key]).toMatchObject({
      value,
      source: scope,
    });
  });

  it.each([
    ['maxConcurrentTests', 10, 6],
    ['maxBootingTests', 4, 2],
    ['maxRunHistory', 5, 2],
  ])(
    'clears the %s override when set back to the default',
    async (key, value, byDefault) => {
      const call = tools();
      await call('set_config', { key, value });

      await call('set_config', { key, value: byDefault });

      expect(parseContent(await call('get_config'))[key]).toEqual({
        value: byDefault,
        default: byDefault,
        source: 'default',
      });
    },
  );

  it('saves telemetry globally whatever scope is asked for', async () => {
    const call = tools();

    const result = await call('set_config', {
      key: 'telemetry',
      value: false,
      scope: 'project',
    });

    expect(parseContent(result).scope).toBe('global');
    expect(parseContent(await call('get_config')).telemetry).toEqual({
      value: false,
      default: true,
      source: 'global',
    });
  });

  it.each([
    ['maxConcurrentTests', 0, 'between 1 and 50'],
    ['maxConcurrentTests', 51, 'between 1 and 50'],
    ['maxConcurrentTests', true, 'between 1 and 50'],
    ['maxBootingTests', 0, 'between 1 and 50'],
    ['maxBootingTests', 51, 'between 1 and 50'],
    ['maxRunHistory', 0, 'between 1 and 100'],
    ['maxRunHistory', 101, 'between 1 and 100'],
    ['telemetry', 1, 'must be a boolean'],
  ])('rejects %s = %s and saves nothing', async (key, value, message) => {
    const result = await tools()('set_config', { key, value });

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toContain(message);
    expect(fs.existsSync(prefsFile)).toBe(false);
  });

  it('is an error to save to the project outside a project', async () => {
    (process.cwd as jest.Mock).mockReturnValue(os.tmpdir());

    const result = await tools()('set_config', {
      key: 'maxRunHistory',
      value: 5,
      scope: 'project',
    });

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(/No .dokkimi\/ directory/);
    expect(fs.existsSync(prefsFile)).toBe(false);
  });

  it('saves globally by default outside a project', async () => {
    (process.cwd as jest.Mock).mockReturnValue(os.tmpdir());

    const result = await tools()('set_config', {
      key: 'maxRunHistory',
      value: 5,
    });

    expect(parseContent(result).scope).toBe('global');
    expect(saved()).toEqual({ maxRunHistory: 5 });
  });

  it('is an error, and keeps the file, when the settings file is broken', async () => {
    fs.mkdirSync(path.dirname(prefsFile), { recursive: true });
    fs.writeFileSync(prefsFile, '{ "maxRunHistory": 5,');

    const result = await tools()('set_config', {
      key: 'maxRunHistory',
      value: 7,
    });

    expect(result.isError).toBe(true);
    expect(parseContent(result).error).toMatch(
      /Failed to update setting: .*can't be read/,
    );
    expect(fs.readFileSync(prefsFile, 'utf-8')).toBe('{ "maxRunHistory": 5,');
  });
});
