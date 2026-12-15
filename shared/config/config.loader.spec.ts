import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'js-yaml';
import type { DokkimiConfig } from './config.types';

type Loader = typeof import('./config.loader');

const shippedConfig = path.join(__dirname, '../../config/config.yaml');
const savedEnv = process.env;
let dir: string;

// A fresh loader: it keeps the first config it loads
function freshLoader(): Loader {
  let loader!: Loader;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loader = require('./config.loader');
  });
  return loader;
}

// The shipped config.yaml, changed by edit, written to a temporary file
function configFile(edit: (config: Record<string, any>) => void): string {
  const config = yaml.load(fs.readFileSync(shippedConfig, 'utf8')) as Record<
    string,
    any
  >;
  edit(config);
  const file = path.join(dir, 'config.yaml');
  fs.writeFileSync(file, yaml.dump(config));
  return file;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkimi-config-'));
  process.env = { ...savedEnv };
  for (const name of [
    'DOKKIMI_CONFIG_PATH',
    'CONTROL_TOWER_HOST',
    'CONTROL_TOWER_PORT',
    'DOKKIMI_MAX_CONCURRENT_NAMESPACES',
    'DOKKIMI_MAX_BOOTING_NAMESPACES',
    'DOKKIMI_POSTHOG_API_KEY',
    'DOKKIMI_POSTHOG_HOST',
  ]) {
    delete process.env[name];
  }
});

afterEach(() => {
  process.env = savedEnv;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('loading the config file', () => {
  it('names the missing file and how to point at another', () => {
    const missing = path.join(dir, 'nope.yaml');

    expect(() => freshLoader().loadConfig(missing)).toThrow(
      `Configuration file not found: ${missing}\nSet DOKKIMI_CONFIG_PATH`,
    );
  });

  it('reads the file DOKKIMI_CONFIG_PATH names', () => {
    process.env.DOKKIMI_CONFIG_PATH = configFile((c) => {
      c.services.controlTower.port = 29001;
    });

    expect(freshLoader().loadConfig().services.controlTower.port).toBe(29001);
  });

  it('throws from getConfig until the config is loaded', () => {
    const loader = freshLoader();

    expect(() => loader.getConfig()).toThrow('Configuration not loaded');
    loader.loadConfig(shippedConfig);
    expect(loader.getConfig().services.controlTower.port).toBe(19001);
  });

  it.each([
    [
      'a port out of range',
      (c: Record<string, any>) => (c.services.controlTower.port = 70000),
      'services.controlTower.port must be a valid port number (1-65535)',
    ],
    [
      'a protocol other than http(s)',
      (c: Record<string, any>) => (c.services.controlTower.protocol = 'ftp'),
      "services.controlTower.protocol must be 'http' or 'https'",
    ],
    [
      'a missing sidecar port',
      (c: Record<string, any>) => delete c.services.testAgent,
      'services.testAgent.port is required',
    ],
    [
      'a fractional concurrency',
      (c: Record<string, any>) => (c.concurrency.maxConcurrentTests = 1.5),
      'concurrency.maxConcurrentTests must be a positive integer (>= 1)',
    ],
    [
      'zero booting tests',
      (c: Record<string, any>) => (c.concurrency.maxBootingTests = 0),
      'concurrency.maxBootingTests must be a positive integer (>= 1)',
    ],
    [
      'a missing poll interval',
      (c: Record<string, any>) => delete c.clusterWatcher.idlePollIntervalMs,
      'clusterWatcher.idlePollIntervalMs must be a positive number',
    ],
    [
      'a negative HTTP timeout',
      (c: Record<string, any>) => (c.timeouts.httpRequest = -1),
      'timeouts.httpRequest must be a positive number',
    ],
    [
      'no network section',
      (c: Record<string, any>) => delete c.network,
      'network configuration is required',
    ],
  ])('rejects %s', (_, edit, error) => {
    expect(() => freshLoader().loadConfig(configFile(edit))).toThrow(
      `Configuration validation failed:\n  - ${error}`,
    );
  });

  it('lists every problem, not only the first', () => {
    const file = configFile((c) => {
      c.services.controlTower.port = 0;
      c.timeouts.metricsInterval = 0;
    });

    expect(() => freshLoader().loadConfig(file)).toThrow(
      'Configuration validation failed:\n' +
        '  - services.controlTower.port must be a valid port number (1-65535)\n' +
        '  - timeouts.metricsInterval must be a positive number',
    );
  });

  it('accepts the shipped config.yaml', () => {
    expect(() => freshLoader().loadConfig(shippedConfig)).not.toThrow();
  });
});

describe('~ in paths', () => {
  it('expands ~/ and a scheme followed by ~/, and nothing else', () => {
    const file = configFile((c) => {
      c.storage.dir = '~/.dokkimi/storage';
      c.database.url = 'file:~/.dokkimi/dokkimi.db';
      c.images.databases.postgres = 'postgres:15';
      c.cors.origins = ['~user/site', 'http://localhost:~/x'];
    });

    const config = freshLoader().loadConfig(file) as DokkimiConfig &
      Record<string, any>;

    expect(config.storage.dir).toBe(
      path.join(os.homedir(), '.dokkimi', 'storage'),
    );
    expect(config.database.url).toBe(
      `file:${path.join(os.homedir(), '.dokkimi', 'dokkimi.db')}`,
    );
    expect(config.images.databases.postgres).toBe('postgres:15');
    expect(config.cors?.origins).toEqual([
      '~user/site',
      'http://localhost:~/x',
    ]);
  });
});

describe('environment overrides', () => {
  it('point the CLI at another Control Tower', () => {
    process.env.CONTROL_TOWER_HOST = 'ct.internal';
    process.env.CONTROL_TOWER_PORT = '29001';

    const { controlTower } = freshLoader().loadConfig(shippedConfig).services;

    expect(controlTower).toMatchObject({ host: 'ct.internal', port: 29001 });
  });

  it('set concurrency', () => {
    process.env.DOKKIMI_MAX_CONCURRENT_NAMESPACES = '3';
    process.env.DOKKIMI_MAX_BOOTING_NAMESPACES = '1';

    expect(freshLoader().loadConfig(shippedConfig).concurrency).toEqual({
      maxConcurrentTests: 3,
      maxBootingTests: 1,
    });
  });

  it.each([
    ['DOKKIMI_POSTHOG_API_KEY', { posthogApiKey: 'phc_test' }],
    ['DOKKIMI_POSTHOG_HOST', { posthogHost: 'https://eu.i.posthog.com' }],
  ])('set %s on a config without a telemetry section', (name, telemetry) => {
    process.env[name] = Object.values(telemetry)[0];
    const file = configFile((c) => delete c.telemetry);

    expect(freshLoader().loadConfig(file).telemetry).toEqual(telemetry);
  });
});
