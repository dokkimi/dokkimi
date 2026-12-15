import * as path from 'path';
import { loadConfig } from './config.loader';
import {
  buildBrokerProxyEnvVars,
  buildDbProxyEnvVars,
  buildInterceptorEnvVars,
} from './go-service-env.builder';
import type { DokkimiConfig } from './config.types';

const config: DokkimiConfig = loadConfig(
  path.join(__dirname, '../../config/config.yaml'),
);

const asMap = (env: Array<{ name: string; value: string }>) =>
  Object.fromEntries(env.map((e) => [e.name, e.value]));

const dbProxy = {
  ctToken: 'tok',
  databaseType: 'postgres',
  databasePort: '5432',
  instanceItemName: 'orders-db',
  namespace: 'dokkimi-run-1',
};

describe('buildDbProxyEnvVars', () => {
  // The port the db-proxy serves queries on, which the test-agent calls
  it.each([
    ['postgres', '15432'],
    ['PostgreSQL', '15432'],
    ['mysql', '13306'],
    ['mariadb', '13306'],
    ['redis', '16379'],
    ['mongodb', '17017'],
    ['cassandra', '8080'],
  ])('gives %s the query port %s', (databaseType, port) => {
    const env = asMap(
      buildDbProxyEnvVars(config, { ...dbProxy, databaseType }),
    );

    expect(env.QUERY_PORT).toBe(port);
    expect(env.DATABASE_TYPE).toBe(databaseType);
  });

  it.each([
    'databaseType',
    'databasePort',
    'instanceItemName',
    'namespace',
  ] as const)('requires %s', (field) => {
    expect(() =>
      buildDbProxyEnvVars(config, { ...dbProxy, [field]: '' }),
    ).toThrow(`${field} is required for DbProxy`);
  });

  it('leaves out optional values that are not set, rather than "undefined"', () => {
    const env = asMap(
      buildDbProxyEnvVars(config, { ...dbProxy, dbUser: 'app' }),
    );

    expect(env.DB_USER).toBe('app');
    expect(env).not.toHaveProperty('DB_PASSWORD');
    expect(env).not.toHaveProperty('TEST_AGENT_URL');
    expect(Object.values(env)).not.toContain('undefined');
  });
});

describe('buildInterceptorEnvVars', () => {
  const interceptor = {
    ctToken: 'tok',
    namespace: 'dokkimi-run-1',
    apiKey: 'key',
  };

  it.each(['apiKey', 'namespace'] as const)('requires %s', (field) => {
    expect(() =>
      buildInterceptorEnvVars(config, { ...interceptor, [field]: '' }),
    ).toThrow(`${field} is required for Interceptor`);
  });

  it('reaches Control Tower on the host from inside Docker, with its token', () => {
    const env = asMap(buildInterceptorEnvVars(config, interceptor));

    expect(env).toMatchObject({
      CONTROL_TOWER_URL: 'http://host.docker.internal:19001',
      DOKKIMI_TOKEN: 'tok',
      PORT: '80',
    });
  });

  it('turns action logging off when the config does', () => {
    const quiet = { ...config, logging: { ...config.logging, actions: false } };

    expect(asMap(buildInterceptorEnvVars(quiet, interceptor)).LOG_ACTIONS).toBe(
      'false',
    );
  });
});

describe('buildBrokerProxyEnvVars', () => {
  it.each([
    'brokerType',
    'brokerPort',
    'instanceItemName',
    'namespace',
  ] as const)('requires %s', (field) => {
    expect(() =>
      buildBrokerProxyEnvVars(config, {
        ctToken: 'tok',
        brokerType: 'kafka',
        brokerPort: '9092',
        proxyPort: '19092',
        instanceItemName: 'events',
        namespace: 'dokkimi-run-1',
        [field]: '',
      }),
    ).toThrow(`${field} is required for BrokerProxy`);
  });
});
