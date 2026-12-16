import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DOKKIMI_VERSION, type DokkimiConfig } from '@dokkimi/config';

type ServiceManager = typeof import('./index');

const NEW_PID = 4242;
const OLD_PID = 100;

let home: string;
// The fake OS: running processes, by pid, with their start time (ms)
let processes: Map<number, number>;
let spawn: jest.Mock;
let killProcess: jest.Mock;
let fetchMock: jest.Mock;
// What answers on Control Tower's port, when it isn't the newly started one
let otherServer: () => Promise<unknown>;
const savedFetch = global.fetch;
const savedEnv = process.env;

const config = {
  services: {
    controlTower: { host: 'localhost', port: 19001, protocol: 'http' },
  },
  concurrency: { maxConcurrentTests: 4, maxBootingTests: 2 },
  database: { url: 'file:~/.dokkimi/dokkimi.db' },
} as unknown as DokkimiConfig;

const daemonJson = () => path.join(home, '.dokkimi', 'daemon.json');
const daemonLock = () => path.join(home, '.dokkimi', 'daemon.lock');

const readDaemonJson = () => JSON.parse(fs.readFileSync(daemonJson(), 'utf8'));

function writeDaemonJson(state: object): void {
  fs.mkdirSync(path.dirname(daemonJson()), { recursive: true });
  fs.writeFileSync(daemonJson(), JSON.stringify(state));
}

// A Control Tower this CLI started earlier, still running
function startOldDaemon(): void {
  processes.set(OLD_PID, Date.now() - 60000);
  writeDaemonJson({
    startedAt: '2026-12-01T10:00:00.000Z',
    pid: OLD_PID,
    pidStartedAt: processes.get(OLD_PID),
  });
}

function healthResponse(body: object = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      status: 'healthy',
      service: 'control-tower',
      version: DOKKIMI_VERSION,
      activeRun: false,
      concurrency: { maxConcurrentTests: 4, maxBootingTests: 2 },
      ...body,
    }),
  };
}

const refused = () => Promise.reject(new TypeError('fetch failed'));

function loadServiceManager(platform: object = {}): ServiceManager {
  let manager!: ServiceManager;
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
    jest.doMock('@dokkimi/platform', () => ({
      isProcessAlive: (pid: number) => processes.has(pid),
      processStartTime: (pid: number) => processes.get(pid) ?? null,
      killProcess,
      isCommandAvailable: () => true,
      execSilent: () => '',
      startDocker: jest.fn(),
      ...platform,
    }));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    manager = require('./index');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    if (!require('./daemon-state').DAEMON_JSON.startsWith(home)) {
      throw new Error('daemon.json is not in the test folder');
    }
  });
  return manager;
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-service-manager-'));
  process.env = { ...savedEnv };
  delete process.env.DOKKIMI_MAX_CONCURRENT_NAMESPACES;
  delete process.env.DOKKIMI_MAX_BOOTING_NAMESPACES;
  delete process.env.DOKKIMI_CT_TOKEN;
  processes = new Map();
  spawn = jest.fn(() => {
    processes.set(NEW_PID, Date.now());
    return { pid: NEW_PID, unref: jest.fn() };
  });
  killProcess = jest.fn(async (pid: number) => {
    processes.delete(pid);
    return { forceKilled: false };
  });
  otherServer = refused;
  // The Control Tower started by the test answers as soon as it runs
  fetchMock = jest.fn(async () =>
    processes.has(NEW_PID) ? healthResponse() : otherServer(),
  );
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  global.fetch = savedFetch;
  process.env = savedEnv;
  fs.rmSync(home, { recursive: true, force: true });
});

describe('ensureServicesRunning', () => {
  it('uses a healthy Control Tower of this version without restarting it', async () => {
    startOldDaemon();
    otherServer = async () => healthResponse();
    const before = fs.readFileSync(daemonJson(), 'utf8');

    await loadServiceManager().ensureServicesRunning(home, config);

    expect(spawn).not.toHaveBeenCalled();
    expect(processes.has(OLD_PID)).toBe(true);
    expect(fs.readFileSync(daemonJson(), 'utf8')).toBe(before);
  });

  it('starts one when none is running, and records its pid', async () => {
    await loadServiceManager().ensureServicesRunning(home, config);

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(readDaemonJson()).toEqual({
      startedAt: expect.any(String),
      pid: NEW_PID,
      pidStartedAt: expect.any(Number),
    });
    expect(fs.existsSync(daemonLock())).toBe(false);
  });

  // Neither waits out the 20-second grace for an unresponsive daemon, which
  // would time this test out
  it.each([
    ['has ended', () => {}],
    ['now belongs to another process', () => processes.set(OLD_PID, 1000)],
  ])(
    'replaces a pid file whose process %s, and kills nothing',
    async (_, setUpPid) => {
      writeDaemonJson({
        startedAt: '2026-12-01T10:00:00.000Z',
        pid: OLD_PID,
        pidStartedAt: Date.now() - 60000,
      });
      setUpPid();

      await loadServiceManager().ensureServicesRunning(home, config);

      expect(killProcess).not.toHaveBeenCalled();
      expect(readDaemonJson().pid).toBe(NEW_PID);
    },
  );

  it('waits for a busy daemon that answers within the grace period', async () => {
    jest.useFakeTimers();
    startOldDaemon();
    let calls = 0;
    otherServer = async () => (++calls < 5 ? refused() : healthResponse());

    const done = loadServiceManager().ensureServicesRunning(home, config);
    await jest.advanceTimersByTimeAsync(10000);
    await done;

    expect(spawn).not.toHaveBeenCalled();
    expect(processes.has(OLD_PID)).toBe(true);
  });

  it('restarts a daemon that stays unresponsive past the grace period', async () => {
    jest.useFakeTimers();
    startOldDaemon();

    const done = loadServiceManager().ensureServicesRunning(home, config);
    await jest.advanceTimersByTimeAsync(21000);
    await done;

    expect(processes.has(OLD_PID)).toBe(false);
    expect(readDaemonJson().pid).toBe(NEW_PID);
  });

  it.each([
    ['another version', { version: '0.5.0' }],
    [
      'other concurrency',
      { concurrency: { maxConcurrentTests: 8, maxBootingTests: 2 } },
    ],
  ])('restarts an idle daemon with %s', async (_, body) => {
    startOldDaemon();
    otherServer = async () => healthResponse(body);

    await loadServiceManager().ensureServicesRunning(home, config);

    expect(processes.has(OLD_PID)).toBe(false);
    expect(readDaemonJson().pid).toBe(NEW_PID);
  });

  it('keeps a daemon of another version while it is running tests', async () => {
    startOldDaemon();
    otherServer = async () =>
      healthResponse({ version: '0.5.0', activeRun: true });

    await loadServiceManager().ensureServicesRunning(home, config);

    expect(spawn).not.toHaveBeenCalled();
    expect(processes.has(OLD_PID)).toBe(true);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('It is running tests'),
    );
  });

  it('keeps a daemon of another version that this CLI did not start', async () => {
    otherServer = async () => healthResponse({ version: '0.5.0' });

    await loadServiceManager().ensureServicesRunning(home, config);

    expect(spawn).not.toHaveBeenCalled();
    expect(killProcess).not.toHaveBeenCalled();
  });

  it('uses a healthy remote Control Tower whatever its version', async () => {
    // A local daemon from before CONTROL_TOWER_HOST was set is left alone
    startOldDaemon();
    otherServer = async () => healthResponse({ version: '0.5.0' });
    const remote = {
      ...config,
      services: {
        controlTower: { host: 'ct.internal', port: 19001, protocol: 'http' },
      },
    } as unknown as DokkimiConfig;

    await loadServiceManager().ensureServicesRunning(home, remote);

    expect(spawn).not.toHaveBeenCalled();
    expect(processes.has(OLD_PID)).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://ct.internal:19001/health',
      expect.anything(),
    );
  });

  it('throws, and starts nothing, when the old daemon cannot be stopped', async () => {
    startOldDaemon();
    otherServer = async () => healthResponse({ version: '0.5.0' });
    killProcess.mockResolvedValue({ forceKilled: true });

    await expect(
      loadServiceManager().ensureServicesRunning(home, config),
    ).rejects.toThrow(`Control Tower (pid ${OLD_PID}) could not be stopped`);

    expect(spawn).not.toHaveBeenCalled();
    expect(fs.existsSync(daemonLock())).toBe(false);
  });

  it('times out with a pointer to the logs when it never becomes healthy', async () => {
    jest.useFakeTimers();
    fetchMock.mockImplementation(refused);

    const done = loadServiceManager().ensureServicesRunning(home, config, 5000);
    const outcome = expect(done).rejects.toThrow(
      'Timed out waiting for Dokkimi to start. Check logs at ~/.dokkimi/logs/',
    );
    await jest.advanceTimersByTimeAsync(6000);
    await outcome;

    expect(spawn).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(daemonLock())).toBe(false);
  });

  it('says another program has the port, and starts nothing', async () => {
    otherServer = async () => healthResponse({ service: 'grafana' });

    await expect(
      loadServiceManager().ensureServicesRunning(home, config),
    ).rejects.toThrow(
      'http://localhost:19001 is answered by another program ("grafana"), not Control Tower, so Dokkimi can\'t start. Stop that program, or set CONTROL_TOWER_PORT to a free port.',
    );

    expect(spawn).not.toHaveBeenCalled();
    expect(fs.existsSync(daemonLock())).toBe(false);
  });

  it('throws and records nothing when the process gets no pid', async () => {
    spawn.mockReturnValue({ pid: undefined, unref: jest.fn() });

    await expect(
      loadServiceManager().ensureServicesRunning(home, config),
    ).rejects.toThrow('Failed to start Dokkimi');

    expect(fs.existsSync(daemonJson())).toBe(false);
    expect(fs.existsSync(daemonLock())).toBe(false);
  });

  it('takes over a lock left by a process that has ended', async () => {
    fs.mkdirSync(path.dirname(daemonLock()), { recursive: true });
    fs.writeFileSync(daemonLock(), '999 1700000000000');

    await loadServiceManager().ensureServicesRunning(home, config);

    expect(readDaemonJson().pid).toBe(NEW_PID);
  });

  it('throws when Docker is not installed', async () => {
    const manager = loadServiceManager({ isCommandAvailable: () => false });

    await expect(manager.ensureServicesRunning(home, config)).rejects.toThrow(
      'Docker is not installed',
    );
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe('shutdownServices', () => {
  it('stops the daemon it started and removes its state', async () => {
    startOldDaemon();

    await loadServiceManager().shutdownServices();

    expect(processes.has(OLD_PID)).toBe(false);
    expect(fs.existsSync(daemonJson())).toBe(false);
  });

  it('kills nothing when the recorded process has ended, and clears the state', async () => {
    writeDaemonJson({
      startedAt: '2026-12-01T10:00:00.000Z',
      pid: OLD_PID,
      pidStartedAt: Date.now() - 60000,
    });

    await loadServiceManager().shutdownServices();

    expect(killProcess).not.toHaveBeenCalled();
    expect(fs.existsSync(daemonJson())).toBe(false);
  });
});

describe('getServiceStatus', () => {
  it('reports a healthy daemon with its pid', async () => {
    startOldDaemon();
    otherServer = async () => healthResponse();

    const status = await loadServiceManager().getServiceStatus(config);

    expect(status).toEqual({
      running: true,
      healthy: true,
      startedAt: '2026-12-01T10:00:00.000Z',
      pid: OLD_PID,
      port: 19001,
      detail: undefined,
    });
  });

  it.each([
    [
      'another program on the port',
      async () => ({
        ok: true,
        status: 200,
        json: async () => ({ status: 'healthy', service: 'grafana' }),
      }),
      'wrong service: grafana',
    ],
    [
      'Control Tower with a failing database',
      async () => healthResponse({ status: 'unhealthy' }),
      'status: unhealthy',
    ],
    ['an HTTP error', async () => ({ ok: false, status: 503 }), 'HTTP 503'],
    ['nothing listening', refused, 'not reachable'],
  ])('reports not running for %s', async (_, server, detail) => {
    otherServer = server;

    const status = await loadServiceManager().getServiceStatus(config);

    expect(status).toMatchObject({ running: false, healthy: false, detail });
  });
});
