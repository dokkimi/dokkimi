// Fake senders: posts log records to Control Tower the way sidecars and test
// agents do, at a fixed offered rate, and measures what happens.
//
// Usage: node load.mjs <kind> <recordsPerSec> <seconds> <port> <instanceIdsCsv>
//   kind: console | http | database | test-execution
//
// Each instance gets 8 senders and a 256-record queue (the test agent's GELF
// forwarder). A full queue drops the record, as the test agent does. A 429 or
// 503 keeps the records and retries after Retry-After, as a well-behaved
// sender does. Prints one JSON line at the end.
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const [kind, rateArg, secArg, portArg, idsArg] = process.argv.slice(2);
const RATE = Number(rateArg);
const SECONDS = Number(secArg);
const PORT = Number(portArg);
const instances = idsArg.split(',');
const SENDERS = 8;
const QUEUE_CAP = 256;
const token = process.env.DOKKIMI_CT_TOKEN;

const agent = new http.Agent({
  keepAlive: true,
  maxSockets: instances.length * SENDERS,
});

const pad = 'x'.repeat(60);
const records = {
  console: (instanceId, n) => ({
    log: `${new Date().toISOString()} stdout F [INFO] request handled path=/api/users status=200 seq=${n} ${pad}`,
    stream: 'stdout',
    time: new Date().toISOString(),
    instanceId,
  }),
  http: (instanceId, n) => {
    const now = new Date().toISOString();
    return {
      logId: randomUUID(),
      instanceId,
      method: 'GET',
      url: `http://users-api:8080/users/${n}`,
      statusCode: 200,
      requestHeaders: { accept: ['application/json'] },
      responseHeaders: { 'content-type': ['application/json'] },
      responseBody: { id: n, name: `user ${n}`, pad },
      origin: 'web',
      target: 'users-api',
      isMocked: false,
      timestamp: now,
      requestSentAt: now,
      responseReceivedAt: now,
    };
  },
  database: (instanceId, n) => ({
    logId: randomUUID(),
    instanceId,
    databaseType: 'postgres',
    databaseName: 'users-db',
    query: 'SELECT id, name FROM users WHERE id = $1',
    params: [n],
    success: true,
    data: [{ id: n, name: `user ${n}` }],
    rowsAffected: 1,
    duration: 2,
    timestamp: new Date().toISOString(),
  }),
  'test-execution': (instanceId, n) => ({
    instanceId,
    eventType: 'REQUEST_COMPLETED',
    message: `Request ${n} completed`,
    stepIndex: n % 20,
    duration: 12,
    timestamp: new Date().toISOString(),
  }),
}[kind];
if (!records) {
  console.error(`unknown kind ${kind}`);
  process.exit(2);
}

function post(body) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const req = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path: `/logs/${kind}`,
        method: 'POST',
        agent,
        timeout: 10_000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Authorization: `Bearer ${token}`,
        },
      },
      (res) => {
        res.resume();
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            retryAfter: Number(res.headers['retry-after'] ?? 0),
            ms: performance.now() - t0,
          }),
        );
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) =>
      resolve({ err: e.code || e.message, ms: performance.now() - t0 }),
    );
    req.end(body);
  });
}

const stats = {
  offered: 0,
  delivered: 0,
  queueDrops: 0,
  retried: 0,
  errors: {},
};
const latencies = [];
const senders = instances.map((instanceId) => ({
  instanceId,
  queue: [],
  seq: 0,
}));
let running = true;

// Open loop: RATE records/s spread over the instances, in 10 ms ticks
const perTick = RATE / senders.length / 100;
let carry = 0;
const producer = setInterval(() => {
  carry += perTick;
  const n = Math.floor(carry);
  carry -= n;
  for (const s of senders) {
    for (let i = 0; i < n; i++) {
      stats.offered++;
      if (s.queue.length >= QUEUE_CAP) {
        stats.queueDrops++;
      } else {
        s.queue.push(records(s.instanceId, s.seq++));
      }
    }
  }
}, 10);

async function send(s) {
  while (running || s.queue.length) {
    const record = s.queue.shift();
    if (!record) {
      await new Promise((r) => setTimeout(r, 5));
      continue;
    }
    const r = await post(JSON.stringify(record));
    latencies.push(r.ms);
    if (r.status >= 200 && r.status < 300) {
      stats.delivered++;
    } else if (r.status === 429 || r.status === 503) {
      stats.retried++;
      s.queue.unshift(record);
      await new Promise((res) => setTimeout(res, (r.retryAfter || 1) * 1000));
    } else {
      const k = r.err || `HTTP ${r.status}`;
      stats.errors[k] = (stats.errors[k] || 0) + 1;
    }
  }
}

const pct = (arr, p) => {
  if (!arr.length) {
    return 0;
  }
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

const t0 = Date.now();
const loops = senders.flatMap((s) =>
  Array.from({ length: SENDERS }, () => send(s)),
);
await new Promise((r) => setTimeout(r, SECONDS * 1000));
clearInterval(producer);
running = false;
const offeredFor = (Date.now() - t0) / 1000;
// Drain what is queued, for at most 60 s
await Promise.race([
  Promise.all(loops),
  new Promise((r) => setTimeout(r, 60_000)),
]);
console.log(
  JSON.stringify({
    kind,
    offeredPerSec: RATE,
    ...stats,
    deliveredPerSec: Math.round(stats.delivered / offeredFor),
    drainSec: Number(((Date.now() - t0) / 1000 - offeredFor).toFixed(1)),
    postMs: {
      p50: Math.round(pct(latencies, 50)),
      p99: Math.round(pct(latencies, 99)),
    },
  }),
);
process.exit(0);
