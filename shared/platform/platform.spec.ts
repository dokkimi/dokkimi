import * as childProcess from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { extract } from 'tar-stream';
import { unix } from './platform-unix';
import { windows } from './platform-windows';
import { createDirectoryTar } from './tar';

jest.mock('child_process', () => ({
  execSync: jest.fn(),
  execFileSync: jest.fn(),
}));

const execSync = childProcess.execSync as unknown as jest.Mock;
const execFileSync = childProcess.execFileSync as unknown as jest.Mock;
const realChildProcess = jest.requireActual('child_process');

const noSuchProcess = () =>
  Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });

beforeEach(() => {
  execSync.mockReset();
  execFileSync.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('platform selection', () => {
  const savedPlatform = process.platform;

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: savedPlatform });
  });

  it.each([
    ['win32', 'where docker'],
    ['linux', 'which docker'],
    ['darwin', 'which docker'],
  ])('on %s, looks commands up with %j', (platform, command) => {
    Object.defineProperty(process, 'platform', { value: platform });
    let isCommandAvailable!: (cmd: string) => boolean;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      ({ isCommandAvailable } = require('./index'));
    });

    expect(isCommandAvailable('docker')).toBe(true);
    expect(execSync).toHaveBeenCalledWith(command, expect.anything());
  });
});

describe('isCommandAvailable', () => {
  it.each([
    ['unix', unix],
    ['windows', windows],
  ])('on %s, is false when the lookup fails', (_, platform) => {
    execSync.mockImplementation(() => {
      throw new Error('not found');
    });
    expect(platform.isCommandAvailable('docker')).toBe(false);
  });
});

describe('processStartTime', () => {
  it('on unix, reads the start of a running process to the second', () => {
    if (process.platform === 'win32') {
      return;
    }
    execFileSync.mockImplementation(realChildProcess.execFileSync);
    const started = Date.now() - process.uptime() * 1000;

    const actual = unix.processStartTime(process.pid);

    expect(actual).not.toBeNull();
    expect(Math.abs(actual! - started)).toBeLessThan(2000);
  });

  it.each([
    ['there is no such process', () => ''],
    [
      'ps fails',
      () => {
        throw new Error('Command failed: ps');
      },
    ],
    ['the output is not a date', () => 'STARTED\n'],
  ])('on unix, is null when %s', (_, ps) => {
    execFileSync.mockImplementation(ps);
    expect(unix.processStartTime(12345)).toBeNull();
  });

  it('on windows, reads the ISO time PowerShell prints', () => {
    execFileSync.mockReturnValue('2026-11-27T01:22:33.0000000Z\r\n');

    expect(windows.processStartTime(12345)).toBe(
      Date.parse('2026-11-27T01:22:33Z'),
    );
  });

  it('on windows, is null when there is no such process', () => {
    execFileSync.mockImplementation(() => {
      throw new Error('Cannot find a process with the process identifier');
    });
    expect(windows.processStartTime(12345)).toBeNull();
  });
});

describe('unix killProcess', () => {
  let alive: boolean;
  let signals: Array<[number, string | number | undefined]>;

  beforeEach(() => {
    jest.useFakeTimers();
    alive = true;
    signals = [];
    jest.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      signals.push([pid, signal]);
      if (!alive) {
        throw noSuchProcess();
      }
      return true;
    });
  });

  it('resolves at once, not forced, when the process is already gone', async () => {
    alive = false;

    await expect(unix.killProcess(4242)).resolves.toEqual({
      forceKilled: false,
    });
    expect(signals).toEqual([
      [-4242, 'SIGTERM'],
      [4242, 'SIGTERM'],
    ]);
  });

  it('stops the process group gracefully when it exits on SIGTERM', async () => {
    const done = unix.killProcess(4242);
    alive = false;
    await jest.advanceTimersByTimeAsync(500);

    await expect(done).resolves.toEqual({ forceKilled: false });
    expect(signals).not.toContainEqual([-4242, 'SIGKILL']);
  });

  it('sends SIGKILL after 3 seconds when the process ignores SIGTERM', async () => {
    const done = unix.killProcess(4242);
    await jest.advanceTimersByTimeAsync(2500);
    expect(signals).not.toContainEqual([-4242, 'SIGKILL']);
    await jest.advanceTimersByTimeAsync(500);

    await expect(done).resolves.toEqual({ forceKilled: true });
    expect(signals).toContainEqual([-4242, 'SIGKILL']);
  });
});

describe('windows killProcess', () => {
  // tasklist lists the pid while the process runs
  function tasklist(alive: () => boolean) {
    execSync.mockImplementation((cmd: string) => {
      if (cmd.startsWith('tasklist')) {
        return alive() ? 'node.exe   4242 Console   1   50,000 K' : '';
      }
      if (cmd === 'taskkill /PID 4242 /T') {
        throw new Error('the process can only be terminated forcefully');
      }
      return '';
    });
  }

  it('forces a process that refuses to close', async () => {
    tasklist(() => true);

    await expect(windows.killProcess(4242)).resolves.toEqual({
      forceKilled: true,
    });
    expect(execSync).toHaveBeenCalledWith(
      'taskkill /PID 4242 /T /F',
      expect.anything(),
    );
  });

  it('forces nothing when the process is already gone', async () => {
    tasklist(() => false);

    await expect(windows.killProcess(4242)).resolves.toEqual({
      forceKilled: false,
    });
    expect(execSync).not.toHaveBeenCalledWith(
      'taskkill /PID 4242 /T /F',
      expect.anything(),
    );
  });
});

describe('getDiskSpaceAvailable (GB)', () => {
  it.each([
    ['512G', 512],
    ['1.5T', 1536],
    ['512M', 0.5],
    ['1048576K', 1],
    ['512Gi', 512],
  ])('on unix, reads df %j', (output, gb) => {
    execSync.mockReturnValue(`${output}\n`);
    expect(unix.getDiskSpaceAvailable()).toBeCloseTo(gb);
  });

  it.each(['', 'Avail', '-'])('on unix, is null for df %j', (output) => {
    execSync.mockReturnValue(output);
    expect(unix.getDiskSpaceAvailable()).toBeNull();
  });

  it('on windows, reads the free bytes wmic prints', () => {
    execSync.mockReturnValue('\r\n\r\nFreeSpace=10737418240\r\n\r\n');
    expect(windows.getDiskSpaceAvailable()).toBe(10);
  });

  it('on windows, is null when wmic fails', () => {
    execSync.mockImplementation(() => {
      throw new Error("'wmic' is not recognized");
    });
    expect(windows.getDiskSpaceAvailable()).toBeNull();
  });
});

describe('createDirectoryTar', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-tar-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function unpack(tar: NodeJS.ReadableStream): Promise<Record<string, string>> {
    return new Promise((resolve, reject) => {
      const files: Record<string, string> = {};
      const reader = extract();
      reader.on('entry', (header, stream, next) => {
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('end', () => {
          files[header.name] = Buffer.concat(chunks).toString();
          next();
        });
      });
      reader.on('finish', () => resolve(files));
      reader.on('error', reject);
      tar.pipe(reader);
    });
  }

  it('packs every file, nested ones too, with paths relative to the directory', async () => {
    fs.mkdirSync(path.join(dir, 'src', 'routes'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:22\n');
    fs.writeFileSync(
      path.join(dir, 'src', 'routes', 'orders.js'),
      'module.exports = {};\n',
    );
    fs.mkdirSync(path.join(dir, 'empty'));

    const files = await unpack(createDirectoryTar(dir));

    expect(files).toEqual({
      Dockerfile: 'FROM node:22\n',
      [path.join('src', 'routes', 'orders.js')]: 'module.exports = {};\n',
    });
  });

  it('throws for a directory that does not exist', () => {
    expect(() => createDirectoryTar(path.join(dir, 'missing'))).toThrow(
      'ENOENT',
    );
  });
});
