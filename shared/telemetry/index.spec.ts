import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Telemetry = typeof import('./index');

const NOTICE = 'Dokkimi collects anonymous usage data';

let home: string;
let spawn: jest.Mock;
let capture: jest.Mock;
let posthogShutdown: jest.Mock;
let PostHog: jest.Mock;
let stderr: jest.SpyInstance;
let exitListeners: NodeJS.ExitListener[];
const savedEnv = process.env;

const prefsFile = () => path.join(home, '.dokkimi', 'config.json');

function writePrefs(prefs: object | string): void {
  fs.mkdirSync(path.dirname(prefsFile()), { recursive: true });
  fs.writeFileSync(
    prefsFile(),
    typeof prefs === 'string' ? prefs : JSON.stringify(prefs),
  );
}

const optedIn = {
  telemetry: { distinctId: 'id-1', enabled: true, firstRunNoticeSeen: true },
};

// A fresh copy of the module with ~ in a temporary folder, as a new CLI
// process gets it. PostHog, child processes and the config file are mocked.
function loadTelemetry(posthogApiKey = 'phc_test'): Telemetry {
  let telemetry!: Telemetry;
  jest.isolateModules(() => {
    // Under Jest, os.homedir() doesn't follow a changed HOME
    jest.doMock('os', () => ({
      ...jest.requireActual('os'),
      homedir: () => home,
    }));
    jest.doMock('child_process', () => ({
      ...jest.requireActual('child_process'),
      spawn,
    }));
    jest.doMock('posthog-node', () => ({ PostHog }));
    jest.doMock('@dokkimi/config', () => ({
      ...jest.requireActual('@dokkimi/config'),
      loadConfig: () => ({
        telemetry: { posthogApiKey, posthogHost: 'https://us.i.posthog.com' },
      }),
    }));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    if (!require('@dokkimi/config').prefsFilePath().startsWith(home)) {
      throw new Error('the prefs file is not in the test folder');
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    telemetry = require('./index');
  });
  return telemetry;
}

// What the detached flush worker was handed, one entry per worker started
function workerPayloads(): Array<{
  distinctId: string;
  events: Array<{ event: string; properties: Record<string, unknown> }>;
}> {
  return spawn.mock.calls.map(([, , opts]) =>
    JSON.parse(opts.env.DOKKIMI_TELEMETRY_PAYLOAD),
  );
}

const workerEvents = () =>
  workerPayloads().flatMap((p) => p.events.map((e) => e.event));

const noticeShown = () =>
  stderr.mock.calls.some(([text]) => String(text).includes(NOTICE));

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-telemetry-'));
  process.env = { ...savedEnv };
  for (const name of [
    'DO_NOT_TRACK',
    'CI',
    'GITHUB_ACTIONS',
    'GITHUB_REPOSITORY',
    'GITHUB_RUN_ID',
  ]) {
    delete process.env[name];
  }
  spawn = jest.fn(() => ({ unref: jest.fn() }));
  capture = jest.fn();
  posthogShutdown = jest.fn().mockResolvedValue(undefined);
  PostHog = jest.fn(() => ({ capture, shutdown: posthogShutdown }));
  stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  exitListeners = process.listeners('exit');
});

afterEach(() => {
  // initTelemetry registers a flush on exit in detached mode
  for (const listener of process.listeners('exit')) {
    if (!exitListeners.includes(listener)) {
      process.removeListener('exit', listener);
    }
  }
  stderr.mockRestore();
  jest.useRealTimers();
  process.env = savedEnv;
  fs.rmSync(home, { recursive: true, force: true });
});

describe('opting out', () => {
  it.each(['1', 'true', ' YES ', 'on'])(
    'DO_NOT_TRACK=%j turns telemetry off over a saved opt-in',
    async (value) => {
      writePrefs(optedIn);
      process.env.DO_NOT_TRACK = value;
      const telemetry = loadTelemetry();

      expect(telemetry.isTelemetryEnabled()).toBe(false);
      telemetry.initTelemetry({ detachedFlush: true });
      telemetry.trackEvent('command_run', { command: 'run' });
      await telemetry.shutdownTelemetry();

      expect(spawn).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, '', '0', 'false', ' FALSE '])(
    'DO_NOT_TRACK=%j leaves telemetry on',
    async (value) => {
      writePrefs(optedIn);
      if (value !== undefined) {
        process.env.DO_NOT_TRACK = value;
      }
      const telemetry = loadTelemetry();

      expect(telemetry.isTelemetryEnabled()).toBe(true);
      telemetry.initTelemetry({ detachedFlush: true });
      telemetry.trackEvent('command_run', { command: 'run' });
      await telemetry.shutdownTelemetry();

      expect(workerEvents()).toEqual(['command_run']);
    },
  );

  it('with DO_NOT_TRACK on a first run, stores no ID and shows no notice', () => {
    process.env.DO_NOT_TRACK = '1';
    const telemetry = loadTelemetry();

    telemetry.initTelemetry({ detachedFlush: true });

    expect(fs.existsSync(prefsFile())).toBe(false);
    expect(noticeShown()).toBe(false);
  });

  it.each([true, false])(
    'a saved opt-out sends nothing (detachedFlush: %s)',
    async (detachedFlush) => {
      writePrefs({ telemetry: { ...optedIn.telemetry, enabled: false } });
      const telemetry = loadTelemetry();

      expect(telemetry.isTelemetryEnabled()).toBe(false);
      telemetry.initTelemetry({ detachedFlush });
      telemetry.trackEvent('command_run', { command: 'run' });
      await telemetry.shutdownTelemetry();

      expect(spawn).not.toHaveBeenCalled();
      expect(capture).not.toHaveBeenCalled();
    },
  );

  it('a saved opt-out holds in CI, where the ID comes from the repository', async () => {
    writePrefs({ telemetry: { ...optedIn.telemetry, enabled: false } });
    process.env.CI = 'true';
    process.env.GITHUB_ACTIONS = 'true';
    process.env.GITHUB_REPOSITORY = 'acme/shop';
    const telemetry = loadTelemetry();

    telemetry.initTelemetry({ detachedFlush: true });
    telemetry.trackEvent('command_run', {});
    await telemetry.shutdownTelemetry();

    expect(spawn).not.toHaveBeenCalled();
  });

  it('a prefs file that cannot be read turns telemetry off', async () => {
    writePrefs('{ "telemetry": ');
    const telemetry = loadTelemetry();

    expect(telemetry.isTelemetryEnabled()).toBe(false);
    telemetry.initTelemetry({ detachedFlush: true });
    telemetry.trackEvent('command_run', {});
    await telemetry.shutdownTelemetry();

    expect(spawn).not.toHaveBeenCalled();
  });

  it('turning it off sends one last event, and nothing after it', async () => {
    writePrefs(optedIn);
    const telemetry = loadTelemetry();
    telemetry.initTelemetry({ detachedFlush: true });

    telemetry.trackEvent('command_run', {});
    telemetry.setTelemetryEnabled(false);
    telemetry.trackEvent('command_run', {});
    await telemetry.shutdownTelemetry();

    expect(workerEvents()).toEqual(['command_run', 'telemetry_opted_out']);
    expect(telemetry.isTelemetryEnabled()).toBe(false);
    expect(JSON.parse(fs.readFileSync(prefsFile(), 'utf-8')).telemetry).toEqual(
      { ...optedIn.telemetry, enabled: false },
    );
  });

  it.each([true, false])(
    'sends nothing from a build without a PostHog key (detachedFlush: %s)',
    async (detachedFlush) => {
      writePrefs(optedIn);
      const telemetry = loadTelemetry('');

      telemetry.initTelemetry({ detachedFlush });
      telemetry.trackEvent('command_run', {});
      await telemetry.shutdownTelemetry();

      expect(spawn).not.toHaveBeenCalled();
      expect(capture).not.toHaveBeenCalled();
    },
  );
});

describe('first run', () => {
  it('shows the notice once and keeps the same ID across runs', async () => {
    const first = loadTelemetry();
    first.initTelemetry({ showFirstRunNotice: true, detachedFlush: true });
    await first.shutdownTelemetry();

    expect(noticeShown()).toBe(true);
    const saved = JSON.parse(fs.readFileSync(prefsFile(), 'utf-8')).telemetry;
    expect(saved).toEqual({
      distinctId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      enabled: true,
      firstRunNoticeSeen: true,
    });

    stderr.mockClear();
    const second = loadTelemetry();
    second.initTelemetry({ showFirstRunNotice: true, detachedFlush: true });
    second.trackEvent('command_run', {});
    await second.shutdownTelemetry();

    expect(noticeShown()).toBe(false);
    expect(workerPayloads()).toEqual([
      expect.objectContaining({
        distinctId: saved.distinctId,
        events: [expect.objectContaining({ event: 'cli_first_run' })],
      }),
      expect.objectContaining({
        distinctId: saved.distinctId,
        events: [expect.objectContaining({ event: 'command_run' })],
      }),
    ]);
  });

  it('in CI, shows no notice and stores no ID', async () => {
    process.env.CI = 'true';
    process.env.GITHUB_REPOSITORY = 'acme/shop';
    const telemetry = loadTelemetry();

    telemetry.initTelemetry({ showFirstRunNotice: true, detachedFlush: true });
    telemetry.trackEvent('command_run', {});
    await telemetry.shutdownTelemetry();

    expect(noticeShown()).toBe(false);
    expect(fs.existsSync(prefsFile())).toBe(false);
    expect(workerPayloads()[0].distinctId).toMatch(/^ci-[0-9a-f]{32}$/);
  });
});

describe('sending', () => {
  it('in detached mode, queues events and hands them to one worker at shutdown', async () => {
    writePrefs(optedIn);
    const telemetry = loadTelemetry();
    telemetry.initTelemetry({ detachedFlush: true });

    telemetry.trackEvent('command_run', { command: 'run' });
    telemetry.trackEvent('run_completed', { outcome: 'passed' });
    expect(spawn).not.toHaveBeenCalled();
    await telemetry.shutdownTelemetry();

    expect(workerPayloads()).toEqual([
      {
        apiKey: 'phc_test',
        host: 'https://us.i.posthog.com',
        distinctId: 'id-1',
        events: [
          {
            event: 'command_run',
            properties: expect.objectContaining({ command: 'run' }),
          },
          {
            event: 'run_completed',
            properties: expect.objectContaining({ outcome: 'passed' }),
          },
        ],
      },
    ]);
  });

  it('starts no worker when nothing was tracked', async () => {
    writePrefs(optedIn);
    const telemetry = loadTelemetry();
    telemetry.initTelemetry({ detachedFlush: true });

    await telemetry.shutdownTelemetry();

    expect(spawn).not.toHaveBeenCalled();
  });

  it('flushes on process exit when shutdown is never called', () => {
    writePrefs(optedIn);
    const telemetry = loadTelemetry();
    telemetry.initTelemetry({ detachedFlush: true });
    telemetry.trackEvent('command_run', {});

    for (const listener of process.listeners('exit')) {
      if (!exitListeners.includes(listener)) {
        listener(0);
      }
    }

    expect(workerEvents()).toEqual(['command_run']);
  });

  it('never throws into the caller when sending fails', async () => {
    // The 2-second cap on the inline flush is a timer
    jest.useFakeTimers();
    writePrefs(optedIn);
    spawn.mockImplementation(() => {
      throw new Error('spawn EAGAIN');
    });
    const detached = loadTelemetry();
    detached.initTelemetry({ detachedFlush: true });
    detached.trackEvent('command_run', {});
    await expect(detached.shutdownTelemetry()).resolves.toBeUndefined();

    capture.mockImplementation(() => {
      throw new Error('queue full');
    });
    posthogShutdown.mockRejectedValue(new Error('ECONNREFUSED'));
    const inline = loadTelemetry();
    inline.initTelemetry({ serviceName: 'control-tower' });
    expect(() => inline.trackEvent('run_started', {})).not.toThrow();
    await expect(inline.shutdownTelemetry()).resolves.toBeUndefined();
  });

  it('stops waiting on a flush that hangs after 2 seconds', async () => {
    jest.useFakeTimers();
    writePrefs(optedIn);
    posthogShutdown.mockReturnValue(new Promise(() => {}));
    const telemetry = loadTelemetry();
    telemetry.initTelemetry({ serviceName: 'control-tower' });
    telemetry.trackEvent('run_started', {});
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ distinctId: 'id-1', event: 'run_started' }),
    );

    let finished = false;
    void telemetry.shutdownTelemetry().then(() => (finished = true));
    await jest.advanceTimersByTimeAsync(1999);
    expect(finished).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(finished).toBe(true);
  });
});
