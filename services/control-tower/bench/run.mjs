// One benchmark trial against a throwaway Control Tower.
//
// Starts Control Tower from dist/ on a new database in a temp directory and on
// its own port (your daemon is untouched), creates a run with stub instances,
// then offers log records at a fixed rate while measuring how Control Tower
// answers /health, from the host and (with --probe) from a container the way
// sidecars reach it.
//
// Usage (after `yarn workspace control-tower build`):
//   node bench/run.mjs [--kind console|http|database|test-execution]
//                      [--rate 1000] [--seconds 30] [--pressure 4] [--probe]
//                      [--instances 13] [--port 19101] [--keep]
//
// --pressure N runs N processes doing write+fsync on the same disk: the
// contention the Docker VM's databases cause during a large run.
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const flag = (name) => args.includes(`--${name}`);
const KIND = opt('kind', 'console');
const RATE = Number(opt('rate', 1000));
const SECONDS = Number(opt('seconds', 30));
const PRESSURE = Number(opt('pressure', 0));
const INSTANCES = Number(opt('instances', 13));
const PORT = Number(opt('port', 19101));

const BENCH = path.dirname(new URL(import.meta.url).pathname);
const CT = path.resolve(BENCH, '..');
const REPO = path.resolve(CT, '../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-bench-'));
const token = randomBytes(24).toString('hex');
const base = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, p, body) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(`${method} ${p}: HTTP ${res.status} ${await res.text()}`);
  }
  return res.json();
}

const pct = (arr, p) => {
  if (!arr.length) {
    return 0;
  }
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

function run(cmd, cmdArgs, extraEnv = {}) {
  const child = spawn(cmd, cmdArgs, {
    env: { ...process.env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const done = new Promise((resolve) => child.on('exit', () => resolve(out)));
  return { child, done };
}

// 1. A new database with the real migrations
const dbUrl = `file:${path.join(dir, 'dokkimi.db')}`;
execFileSync(
  process.execPath,
  [
    path.join(REPO, 'node_modules/prisma/build/index.js'),
    'migrate',
    'deploy',
    `--config=${path.join(REPO, 'shared/prisma/prisma.config.ts')}`,
  ],
  { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: 'pipe' },
);

// 2. Control Tower on it
const ct = spawn(process.execPath, ['dist/main.js'], {
  cwd: CT,
  env: {
    ...process.env,
    DOKKIMI_DATABASE_URL: dbUrl,
    CONTROL_TOWER_PORT: String(PORT),
    DOKKIMI_CT_TOKEN: token,
    LOG_FILE: process.env.BENCH_LOG_FILE ?? path.join(dir, 'ct.log'),
    DO_NOT_TRACK: '1',
  },
  stdio: ['ignore', fs.openSync(path.join(dir, 'ct.stdout'), 'w'), 'inherit'],
});
const ctExited = new Promise((r) => ct.on('exit', r));
for (let i = 0; ; i++) {
  try {
    if ((await api('GET', '/health')).status === 'healthy') {
      break;
    }
  } catch {
    // not up yet
  }
  if (i > 60) {
    throw new Error(`Control Tower didn't start; see ${dir}/ct.log`);
  }
  await sleep(500);
}

// 3. Stub instances for the records to belong to (never deployed)
const created = await api('POST', '/runs', {
  definitions: Array.from({ length: INSTANCES }, (_, i) => `bench-${i + 1}`),
  projectPath: dir,
});
const ids = created.instances.map((i) => i.id);

// 4. Disk pressure, senders, the container probe, and health from the host
const pressure = Array.from({ length: PRESSURE }, () =>
  run(process.execPath, [
    path.join(BENCH, 'disk-pressure.mjs'),
    dir,
    String(SECONDS + 8),
  ]),
);
await sleep(PRESSURE ? 2000 : 0);
const load = run(
  process.execPath,
  [
    path.join(BENCH, 'load.mjs'),
    KIND,
    String(RATE),
    String(SECONDS),
    String(PORT),
    ids.join(','),
  ],
  { DOKKIMI_CT_TOKEN: token },
);
const probe = flag('probe')
  ? run('docker', [
      'run',
      '--rm',
      '-v',
      `${path.join(BENCH, 'probe.sh')}:/probe.sh:ro`,
      '--entrypoint',
      'sh',
      'curlimages/curl:8.11.1',
      '/probe.sh',
      String(PORT),
      String(SECONDS - 4),
    ])
  : null;

const health = [];
let healthFailures = 0;
let sampling = true;
const sampler = (async () => {
  while (sampling) {
    const t0 = performance.now();
    try {
      const h = await api('GET', '/health');
      health.push({ ms: performance.now() - t0, eventLoop: h.eventLoop });
    } catch {
      healthFailures++;
    }
    await sleep(250);
  }
})();

const loadOut = await load.done;
sampling = false;
await sampler;
const probeOut = probe ? await probe.done : null;
await Promise.all(pressure.map((p) => p.done));

// 5. What Control Tower stored, once it has caught up
const path_ = `/logs/${KIND}/instance`;
let stored = -1;
for (let i = 0; i < 30; i++) {
  const totals = await Promise.all(
    ids.map((id) => api('GET', `${path_}/${id}?limit=1`)),
  );
  const now = totals.reduce((n, t) => n + t.total, 0);
  if (now === stored) {
    break;
  }
  stored = now;
  await sleep(1000);
}

// 6. Delete the run (its logs go in the background, a chunk at a time, and
// dokkimi.db is vacuumed) and keep measuring /health until they are gone
const deleting = [];
const deleteStart = Date.now();
await api('DELETE', `/runs/all?projectPath=${encodeURIComponent(dir)}`).catch(
  () => {},
);
let left = stored;
while (left > 0 && Date.now() - deleteStart < 60_000) {
  const t0 = performance.now();
  const h = await api('GET', '/health');
  deleting.push({ ms: performance.now() - t0, eventLoop: h.eventLoop });
  const totals = await Promise.all(
    ids.map((id) => api('GET', `${path_}/${id}?limit=1`)),
  );
  left = totals.reduce((n, t) => n + t.total, 0);
  await sleep(250);
}
const deleteSec = (Date.now() - deleteStart) / 1000;

ct.kill('SIGTERM');
await ctExited;

// 6. Report
const result = JSON.parse(loadOut.trim().split('\n').at(-1));
const hms = health.map((h) => h.ms);
const loopP99 = health
  .map((h) => h.eventLoop?.p99Ms)
  .filter((v) => v !== undefined);
const summary = {
  ...result,
  stored,
  pressure: PRESSURE,
  healthMs: {
    p50: Math.round(pct(hms, 50)),
    p99: Math.round(pct(hms, 99)),
    max: Math.round(Math.max(0, ...hms)),
    failures: healthFailures,
  },
  ...(loopP99.length ? { eventLoopP99MaxMs: Math.max(...loopP99) } : {}),
  deleting: {
    seconds: Number(deleteSec.toFixed(1)),
    left,
    healthMaxMs: Math.round(Math.max(0, ...deleting.map((h) => h.ms))),
    eventLoopP99MaxMs: Math.max(
      0,
      ...deleting.map((h) => h.eventLoop?.p99Ms ?? 0),
    ),
  },
  ...(probeOut ? { containerProbe: probeOut.trim().split('\n').at(-1) } : {}),
};
console.log(JSON.stringify(summary, null, 2));
if (flag('keep')) {
  console.log(`kept: ${dir}`);
} else {
  fs.rmSync(dir, { recursive: true, force: true });
}
