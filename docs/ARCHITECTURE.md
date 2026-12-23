# Dokkimi Architecture

How Dokkimi works, from `dokkimi run` to test results.

---

## System Overview

Dokkimi deploys user-defined services into isolated Docker networks, intercepts all traffic between them, runs test steps, validates assertions, and reports results. It runs in two modes:

- **Local** — Control Tower runs locally as a background daemon, SQLite for storage

PostgreSQL is only used when Control Tower is packaged into a Docker image and tested via Dokkimi's own definitions. In normal use, it's always SQLite.

---

## Services

### Node.js / NestJS

Backend is a single service — **Control Tower** on port `19001`. Log ingestion and test
validation live as feature modules inside it.

| Service                | Port  | Responsibility                                                                                                                                                             |
| ---------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Control Tower (CT)** | 19001 | REST API, Docker orchestration, namespace lifecycle, config file management, log ingestion, test-completion handling, assertion result storage, container exit monitoring. |

CT's internal feature modules:

| Module                                | Responsibility                                                                                             |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `namespace/` + `namespace-lifecycle/` | Docker orchestration (create networks, start/stop containers)                                              |
| `runs/`                               | Run creation, deployment, status, stop/delete, staged deployment (`POST /instances/:id/run-stage`)         |
| `log-processing/` (formerly LPS)      | Log ingestion (`POST /logs/*`): hands records to the log store, answers 429 when it is full                |
| `log-query/`                          | Log read path (`GET /logs/*/instance/:id`)                                                                 |
| `log-store/`                          | Stored logs: a log worker thread owns `logs.db` and writes in batches (see Database)                       |
| `prisma/`                             | Run state: `PrismaService` forwards every call to the run-state worker thread (see Database)               |
| `test-validation/` (formerly TVS)     | Receives and stores assertion results from test-agent, updates test status, calls `RunsService` in-process |
| `health/`                             | Single aggregated `/health`; readiness updates from sidecars via `POST /health/status`                     |
| `auth/`                               | Who may call Control Tower: the daemon token, instance tokens and the `Host` check (see below)             |

### Go (run inside Docker containers as sidecars)

| Service          | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Interceptor**  | HTTP traffic interception, mock responses, log publishing to Control Tower. Two variants: sidecar (requests made by a service, worker or browser) and global (requests made by test steps)                                                                                                                                                                                                                            |
| **Test Agent**   | Reads test config from bind-mounted config file, gates on staged deployment and health (for each stage, calls `POST /instances/:id/run-stage`, which returns once CT has deployed it, then waits for it to be healthy; CT starts stage 0 by itself), executes test steps (HTTP, DB, UI, wait), validates assertions inline against in-memory logs, reports results to Control Tower, POSTs `/test-complete` when done |
| **DB Proxy**     | Wire protocol proxy sidecar for databases. Transparent TCP proxy that parses each database's native wire protocol to extract and log queries without modifying traffic. Variants for PostgreSQL, MySQL, MongoDB, Redis                                                                                                                                                                                                |
| **Broker Proxy** | Wire protocol proxy sidecar for message brokers. Transparent TCP proxy that relays all frames unchanged while inspecting publish/deliver operations to log message metadata and bodies. Currently supports AMQP 0-9-1 (RabbitMQ)                                                                                                                                                                                      |

### Applications

| App     | Technology         | Purpose                                                       |
| ------- | ------------------ | ------------------------------------------------------------- |
| **CLI** | Node.js/TypeScript | Primary interface: `dokkimi run`, `validate`, `inspect`, etc. |

---

## Data Flow: `dokkimi run`

```
User runs: dokkimi run [target]
       │
       ▼
┌─ CLI ─────────────────────────────────────┐
│ 1. Resolve definitions from .dokkimi/     │
│ 2. Interpolate {{VAR}} in items           │
│ 3. Interpolate ${{VAR}} from config.yaml  │
│ 4. Ensure background services running     │
│ 5. POST /runs to Control Tower            │
└───────────────┬───────────────────────────┘
                │
                ▼
┌─ Control Tower ───────────────────────────┐
│ 1. Create Run record (PENDING → RUNNING)  │
│ 2. Create Docker network                  │
│ 3. Group items by stage property          │
│ 4. Start global interceptor + Test Agent  │
│    - Bind-mount config file (test config) │
│ 5. Deploy stage 0 containers + sidecars:  │
│      * Sidecar Interceptor (HTTP logging) │
│      * DNSMasq (service discovery)        │
│      * DB Proxy (for databases)           │
│      * Broker Proxy (for brokers)         │
└───────────────┬───────────────────────────┘
                │
                ▼
┌─ Inside Docker Network ──────────────────┐
│                                           │
│  Test Agent staged health loop:           │
│    For each stage:                        │
│      - POST /instances/:id/run-stage,     │
│        answered once CT has deployed it   │
│      - Wait for its items to be healthy   │
│    All stages healthy → run tests         │
│                                           │
│  Test Agent:                              │
│    1. Reads test steps from config file   │
│    2. Executes steps (HTTP, DB, UI, wait) │
│    3. Collects logs in memory from        │
│       interceptors and GELF receiver      │
│    4. Validates assertions inline against │
│       in-memory logs (no CT round-trip)   │
│    5. Reports assertion results to CT     │
│       via POST /logs/test-validation      │
│    6. POSTs /test-complete to CT          │
│                                           │
│  Interceptors  → POST /logs/http → TA + CT  │
│  Services, workers → GELF UDP → Test Agent  │
│               → POST /logs/console → CT     │
│  DBs, brokers → Docker log stream → CT      │
│  DB Proxy     → POST /logs/database → TA+CT │
│  Broker Proxy → POST /logs/message → TA + CT│
└───────────────┬───────────────────────────┘
                │
                ▼
┌─ Control Tower: log-processing module ────┐
│ 1. Receives HTTP/console/DB/message/      │
│    test-exec logs on /logs/*              │
│ 2. Queues them for the log worker         │
│    (logs.db, written in batches)          │
└───────────────┬───────────────────────────┘
                │
                ▼
┌─ Control Tower: test-validation module ───┐
│ 1. Receives assertion results from        │
│    test-agent via POST /logs/test-        │
│    validation (stores to database)        │
│ 2. Receives POST /test-complete from      │
│    test-agent                             │
│ 3. Calls RunsService.handleValidation-    │
│    Complete in-process (no HTTP hop)      │
└───────────────┬───────────────────────────┘
                │
                ▼
┌─ Cleanup ─────────────────────────────────┐
│ CT runs: stops instance (Docker container │
│          removal + network cleanup)       │
│ Then calls handleInstancesStopped, which  │
│   completes the run or deploys pending    │
│   instances                               │
└───────────────┬───────────────────────────┘
                │
                ▼
┌─ CLI ─────────────────────────────────────┐
│ Polls CT for results → displays to user   │
└───────────────────────────────────────────┘
```

**Crashes:** from the deployment of stage 0 until teardown, CT asks Docker every 3 seconds for the instance's exited containers of any role (`DockerDeployerService.monitorForCrashedContainers`). If one has exited while the test is still going, the instance is marked `FAILED` with the exit code and last log lines, torn down, and the run continues or completes. A failed check is retried 3 seconds later. When a container exits right away and the deployment fails, the error shows that container's exit code and logs. A stage that fails to deploy, at any stage, fails the instance with its error (`DockerDeployerService` handles it for every stage).

**No result:** the same check fails an instance that has no test result 2 × `config.timeoutSeconds` + 60s after stage 0 was deployed. The test agent spends up to `timeoutSeconds` getting the stages healthy and up to `timeoutSeconds` running the tests, and its `/test-complete` POST can take 30s. So this only happens when the result was lost on the way or the test agent hung. The error has the test agent's last log lines, the only record of what happened, since teardown removes its container. `RunsService.handleTestCompletion` ends the wait (`NamespaceLifecycleService.resultReceived`) before its first `await`, so a result being stored can't be overtaken by the deadline. The deadlines are kept in memory: a Control Tower restart cancels active runs anyway.

**Teardown:** CT first stops the running sidecars that send logs (interceptors, DB and broker proxies, test agent) with SIGTERM and 10 seconds' grace, so each sends the logs still queued, then force-removes every container of the instance and its network. The test agent also sends its queued events before it reports the run complete.

**Status changes** that can race check the current status in the same query: `markRunning` (only from `STARTING`), `failIfActive` and the test result (only while `STARTING` or `RUNNING`, and without a test result). So a finished test can't be marked as failed, and a crash message isn't lost.

---

## Docker Network Structure

Each test run gets an isolated Docker network. Container topology:

```
dokkimi-{run-id} (Docker network)
│
├── interceptor (standalone container on network)
│   └── interceptor (test-step requests + mocks)
│
├── user-service group (shared network namespace)
│   ├── user-service (primary container, network alias)
│   └── dnsmasq (joins user container's network namespace)
│
├── postgres-db group (shared network namespace)
│   ├── db-proxy (primary container, network alias)
│   └── postgres (joins db-proxy's network namespace)
│
├── rabbitmq group (shared network namespace)
│   ├── broker-proxy (primary container, network alias)
│   └── rabbitmq (joins broker-proxy's network namespace)
│
├── test-agent (standalone container on network)
│   └── test-agent (executes test steps)
│
└── bind-mounted config files
    ├── testConfig (test steps for test-agent)
    ├── httpMocks (mock rules for interceptors)
    ├── urlMap (service discovery routing)
    └── databaseMap (database connection info)
```

An item's `maxCpu` and `maxMemory` become Docker's CPU and memory limits (`NanoCpus`, `Memory`) on its own container: the service, worker, database or broker. Sidecars aren't limited.

### Sidecar Pattern

Every user service gets two sidecars:

1. **Sidecar Interceptor** — sits between the service and all outbound HTTP. Captures request/response pairs, POSTs them to Control Tower's `log-processing` module, and can serve mock responses based on config file rules. Mocks are checked first, for every request. Then a request goes to the service whose name is exactly its host, or else to the real host, over the scheme the caller used. Test steps send the target as the first path segment; the global interceptor moves it to the host and applies the same rule. Each forwarded request uses a new connection, and the interceptor adds no headers to the requests and responses it forwards. A test step's URL may include a scheme; the test agent passes it in `X-Dokkimi-Scheme`, which the interceptor uses instead of its default (the service's own scheme, or HTTPS for an external host) and strips before forwarding. The logged URL is the request as sent, path and query still percent-encoded. When it can't deliver a test step's request, its 502 carries `X-Dokkimi-Error`, so the test agent fails the step instead of treating it as the service's answer (the header name is defined in both the interceptor and the test agent).
2. **DNSMasq** — rewrites DNS so service-to-service calls route through the interceptor. Joins the user container's network namespace.

Console logs of services and workers go through Docker's GELF log driver to the test agent (which reassembles a chunked line, over about 1.4 KB, by its message ID, so lines from services logging at once don't mix), which forwards them to Control Tower (`POST /logs/console`). Console logs of databases and brokers are streamed from the Docker API to Control Tower.

Databases additionally get a **DB Proxy** sidecar — a transparent wire protocol proxy that sits between the application and the database. Client connections hit the proxy port, which forwards traffic to the real database while parsing the native wire protocol (MongoDB OP_MSG, PostgreSQL frontend/backend messages, MySQL packet protocol, Redis RESP) to extract queries and results for logging. The proxy also runs adaptive health checks (500ms polling while booting, 20s once healthy) and reports readiness to Control Tower. MongoDB uses a sentinel document written by the final init script to ensure health checks don't pass before database initialization completes.

### DB Proxy Variants

Each variant is a standalone Go binary that shares infrastructure from `services/db-proxy/shared/` (config loading, adaptive health checker, async query logger).

| Variant    | Proxy Port | Wire Protocol                          | Health Check                                   |
| ---------- | ---------- | -------------------------------------- | ---------------------------------------------- |
| MongoDB    | 17017      | OP_MSG BSON parsing                    | Sentinel document in `dokkimi_internal.health` |
| PostgreSQL | 15432      | PG frontend/backend message protocol   | `db.Ping()` (TCP only after init completes)    |
| MySQL      | 13306      | MySQL packet protocol (4-byte framing) | `db.Ping()` (TCP only after init completes)    |
| Redis      | 16379      | RESP2/RESP3                            | Redis `PING` command                           |

All variants log asynchronously via a buffered channel (capacity 1000) and POST each entry to Control Tower's `/logs/database` endpoint.

### Broker Proxy

The broker proxy follows the same sidecar pattern as DB Proxy but for message brokers. It sits between the application and the broker, transparently relaying all wire protocol frames while inspecting specific operations for logging.

| Variant | Proxy Port (default) | Internal Port | Wire Protocol            | Logged Operations            | Health Check                        |
| ------- | -------------------- | ------------- | ------------------------ | ---------------------------- | ----------------------------------- |
| AMQP    | 5672                 | 10672         | AMQP 0-9-1 frame parsing | Basic.Publish, Basic.Deliver | TCP connect to upstream broker port |
| Kafka   | 9092                 | 19092         | Kafka binary protocol    | Produce, Fetch               | TCP connect to upstream broker port |

The broker shares the proxy's network namespace. The proxy listens on the item's `port` (the default above), which is the port services connect to; Kafka advertises it, so clients reconnect through the proxy. The broker always listens on the internal port. The validator rejects a `port` the broker uses itself (`BROKER_RESERVED_PORTS`).

The proxy forwards every message unchanged via raw TCP relay before inspecting it. Only produce/publish and deliver/fetch operations are parsed to extract message metadata and body. Message logs are POSTed to both Control Tower (`/logs/message`) and the test agent (`/logs/message`), following the same dual-delivery pattern as HTTP logs.

Protocol-specific metadata is stored in a `metadata` JSON column:

- AMQP: `exchange`, `routingKey`
- Kafka: `topic`, `partition`, `key`, `offset` (consume only)

Infrastructure lives in `services/broker-proxy/`:

- `shared/` — config, health checker, message logger (reused across protocols)
- `amqp/` — AMQP 0-9-1 proxy, protocol parser, connection relay
- `kafka/` — Kafka binary protocol proxy, request/response parser, produce/fetch interception

---

## Database

SQLite, two files in `~/.dokkimi/`:

- `dokkimi.db`: run state (runs, instances, items, assertion results, artifacts), through Prisma. Rollback journal, not WAL: the CLI runs `prisma migrate deploy` while Control Tower has the file open, and Prisma's migration engine can't open a WAL database another connection holds.
- `logs.db`: stored logs (HTTP, console, database, message, test-execution) and per-instance drop counts. Its schema is in `log-store/log-tables.ts`, migrated by the log worker (`PRAGMA user_version`), not by Prisma. WAL with `synchronous=NORMAL`: a commit survives a Control Tower crash; an OS crash or power loss can lose the last few batches.

**Control Tower's main thread never runs a database statement.** The SQLite driver executes statements synchronously on the thread that calls it, and Control Tower shares its disk with the Docker VM's databases: under that contention a single commit takes tens of milliseconds to a second, and on the main thread every one froze health checks, sidecars and the CLI. Two worker threads own the databases instead:

- **Run-state worker** (`prisma/run-state.worker.ts`) holds the `PrismaClient`. `PrismaService` keeps Prisma's model API (`prisma.run.update(...)`) and forwards each call; results cross by structured clone (Dates and JSON survive; errors keep message, `code` and `meta`, not their class). The one multi-statement transaction and raw SQL (`ping`, `vacuum`) are named operations of the worker.
- **Log worker** (`log-store/log.worker.ts`) owns `logs.db` and uses `libsql` directly (Prisma's batch insert resets `synchronous` to FULL and is about half as fast). `LogStoreService.enqueue` hands it rows and returns; it commits per kind every 500 rows or 100 ms. Reads, flushes and deletes run between batches, in order. In flight is bounded (10,000 rows per kind, 50,000 console, 256 MB): past it, ingestion answers `429` with `Retry-After`, and `503` while the store is unavailable or shutting down.

Logs and run state are separate files so a long log batch never holds up a run-state write. There are no foreign keys between them: deleting a run deletes its instances' logs through the log worker, in chunks between writes, and the space is returned with incremental vacuum; at startup, logs of instances that no longer exist are deleted. Teardown waits (up to 10 s) for everything the instance's senders delivered to be written before marking it STOPPED, so a finished run's logs are complete. Control Tower's shutdown writes everything it accepted before closing `logs.db` (also up to 10 s; `dokkimi shutdown` sends SIGKILL after 3 s, so a large backlog can be cut short).

Control Tower's own log file is written asynchronously for the same reason (`logging/rotating-file-writer.ts`).

A PostgreSQL Prisma schema also exists for when Control Tower runs inside a Docker image (tested by Dokkimi's own definitions), but normal usage is always SQLite. On Postgres the same two workers run: the log worker writes the log tables of the Postgres database with the same SQL (`log-store/log-writer.ts`; only the connection adapter differs), so the self-tests exercise the code users run. The log tables exist only in the Postgres Prisma schema, which keeps them for that database's schema.

Log ingestion is HTTP-only — interceptors, DB Proxy, Broker Proxy and the test agent (for GELF console logs) POST to Control Tower. Console logs of databases and brokers are streamed from the Docker API.

---

## Communication Patterns

| From            | To                                            | Method               | Purpose                                                                                |
| --------------- | --------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------- |
| CLI             | Control Tower                                 | HTTP REST            | Create runs, submit definitions, poll results                                          |
| Control Tower   | Docker API                                    | dockerode            | Create/delete networks, start/stop containers, stream logs                             |
| Test Agent      | Interceptor                                   | HTTP                 | Test step execution — requests route through the interceptor, enabling traffic capture |
| Interceptor     | Control Tower `/logs/*`                       | HTTP POST            | HTTP traffic logs                                                                      |
| Docker API      | Control Tower `/logs/console`                 | Log streaming        | Console logs of databases and brokers                                                  |
| Test Agent      | Control Tower `/logs/console`                 | HTTP POST            | Console logs of services and workers, received over GELF                               |
| DB Proxy        | Control Tower and Test Agent `/logs/database` | HTTP POST            | Database logs                                                                          |
| Broker Proxy    | Control Tower and Test Agent `/logs/message`  | HTTP POST            | Broker message logs                                                                    |
| Sidecars        | Control Tower `/health/status`                | HTTP POST            | Readiness updates                                                                      |
| Interceptors    | Test Agent `/logs/http`                       | HTTP POST            | HTTP traffic logs (test-agent buffers in memory for inline validation)                 |
| Docker (GELF)   | Test Agent (GELF UDP :12201)                  | GELF UDP             | Console logs of services and workers, for inline assertion validation                  |
| Test Agent      | Control Tower `/instances/:id/run-stage`      | HTTP POST            | Deploy a stage, or wait for stage 0                                                    |
| Test Agent      | Control Tower `/logs/test-validation`         | HTTP POST            | Assertion results (validated inline by test-agent, stored by CT)                       |
| Test Agent      | Control Tower `/test-complete`                | HTTP POST            | Test completion notification                                                           |
| CT modules      | Run-state worker → `dokkimi.db`               | Prisma (forwarded)   | Run state and assertion results                                                        |
| CT modules      | Log worker → `logs.db`                        | `LogStoreService`    | Store and read logs                                                                    |
| test-validation | RunsService (in-process)                      | direct injected call | Signal validation complete → CT updates run status                                     |

### Who may call Control Tower

Every request passes one global guard (`auth/`):

- **`Host` check, first.** The `Host` header must name `localhost`, `127.0.0.1`, `[::1]`, `0.0.0.0`, `host.docker.internal`, the configured `CONTROL_TOWER_HOST`, a name in `DOKKIMI_CT_ALLOWED_HOSTS`, or any IP address (the interceptor health-checks a service at its container IP). Anything else gets 403. This stops DNS rebinding, which needs a hostname the attacker controls.
- **Daemon token.** Generated when Control Tower starts and written to `~/.dokkimi/ct-token` (mode 0600) before it listens, or taken from `DOKKIMI_CT_TOKEN` when that is set (a container, or a remote Control Tower and its clients), in which case no file is written. The CLI, MCP server and service manager send it as `Authorization: Bearer <token>`. It allows every route.
- **Instance token.** `<instanceId>.<secret>`, issued when an instance is deployed and dropped at its teardown, kept only in memory. It is passed to that instance's sidecars only, as `DOKKIMI_TOKEN`, and allows only the routes marked `@SidecarRoute()`: `/logs/*`, `/health/status`, `/artifacts`, `/test-complete` and `/instances/:id/run-stage`. On those routes `SidecarBindingInterceptor` replaces the body's instance (`instanceId`, or `testRunId`) with the token's, on every entry of an array, and refuses an `instanceItemId` of another instance. `run-stage` must name the token's own instance.
- **Open:** `GET /health` only. Anything else without a valid token gets 401.

Sidecars add the token only to requests bound for Control Tower, never to the test agent's endpoints or to traffic they proxy for the service under test. CORS allows no origin by default (`cors.origins`).

### Log delivery reliability ("captured means observable")

Sidecars (interceptor, db-proxy, broker-proxy) dual-write every captured log: to Control
Tower `/logs/*` (the durable record) and to the test-agent (the copy assertions read).
Both writes are at-least-once: each send retries up to 3 attempts with backoff
(transport errors, 5xx and 429 — any other 4xx is a deterministic validation reject and is
never retried). Control Tower answers 429 when its log store has too much waiting to be
written, so a sender holds the record and sends it again. To make retries safe, every log is stamped with a random `logId` at
capture time; the test-agent's step log buffer drops IDs it has already seen during the
run (the seen-set survives window flushes, since a retry can straddle a step boundary),
and CT's log store has a `[logId, timestamp]` unique index and inserts with
`ON CONFLICT DO NOTHING`, so a second copy is skipped. The constraint is composite so it remains valid if the log
tables ever become TimescaleDB hypertables (unique indexes there must include the
partitioning column) — and it works because retries reuse the capture-time timestamp.
Logs without a `logId` (older sidecars) skip dedup and behave as before.

Not every sender can resend. Console lines Control Tower collects itself (from the
proxy containers) and the `REQUEST_SKIPPED` events it writes are counted per instance
when the log store refuses them, as is a batch that fails to write; `GET
/logs/drops/instance/:id` returns the counts, and `dokkimi dump` shows them as
`logsDropped`. The test agent's GELF forwarder and its test-execution logger retry the same way as
the sidecars (`test-agent/ct_post.go`); a record still refused after the third attempt
is dropped and isn't counted.

---

## Service Manager

The CLI uses `@dokkimi/service-manager` to manage Control Tower as a background daemon:

1. **Startup**: `dokkimi run` calls `ensureServicesRunning()` which, holding `~/.dokkimi/daemon.lock`:
   - Checks Docker is running (auto-starts Docker on macOS)
   - Runs Prisma migrations if needed
   - Health-checks Control Tower at its configured port. One the CLI started that doesn't answer is given 20 seconds (it may be busy) before it is restarted
   - Restarts one at another version (e.g. after an upgrade) only when no run is active; otherwise it is used and a warning printed
   - Spawns it, if needed, as a detached child process, and writes its PID and start time to `~/.dokkimi/daemon.json`

   A PID identifies a process only together with its start time: a PID is reused once its process ends, often after a reboot. The CLI only kills, or waits on, a PID from `daemon.json` or `daemon.lock` whose process started at the recorded time.

2. **Health checks**: Control Tower's `GET /health` is open, but without the daemon token returns only `{ status, service }`. With it, it returns `{ status, service, version, activeRun, eventLoop, logStore, concurrency, checks }` (`eventLoop`: how long the main thread was held up over the last 10 s; `logStore`: rows waiting to be written, refused and dropped), which the restart check above reads, so the service manager sends the token. `status` is `unhealthy` (still HTTP 200) when its database fails, and counts as not ready.

3. **Logs**: Each service writes to `~/.dokkimi/logs/{service}.log` via a rotating file writer (10 MB max, 1 backup).

4. **Shutdown**: `dokkimi shutdown` sends SIGTERM to the daemon's process group, with SIGKILL fallback after 3 seconds (Windows: `taskkill /T`, then `/F`), and fails if it is still running.

---

## Definition Resolution

Before any run, the CLI resolves `.dokkimi/` definition files:

1. **Scan** — find all `.json`, `.yaml`, `.yml` files in `.dokkimi/`
2. **Parse** — YAML or JSON
3. **Resolve `$ref`** — inline shared fragments from `shared/` directory
4. **Interpolate `{{VAR}}` in items** — replace build-time variables from merged map (config.yaml env + definition-level `variables`)
5. **Interpolate `${{VAR}}`** — replace config references from `config.yaml` env map
6. **Validate** — check required fields, types, constraints
7. **Submit** — send resolved definitions to Control Tower

---

## Config

Configuration lives in `config/config.yaml`. Loaded at startup by `@dokkimi/config` (`DOKKIMI_CONFIG_PATH` overrides the location, `DOKKIMI_DATABASE_URL` the database URL). Services read their port, database URL, timeouts, and feature flags from this config.

User-level project config lives in `.dokkimi/config.yaml`:

```yaml
dokkimi: 0.1.0 # Version pin (CLI warns if outdated)
env: # Build-time variables
  REGISTRY: ghcr.io/org
  IMAGE_TAG: v1.2.3
```

---

## npm Package Layout

When installed via `npm install -g dokkimi`, the package preserves the monorepo structure so `resolveAppRoot()` can locate services:

```
dokkimi/
├── package.json              # workspaces: [] (marker for resolveAppRoot)
├── apps/cli/dist/            # Compiled CLI
├── services/
│   └── control-tower/dist/   # Compiled NestJS (single service)
├── shared/
│   ├── config/dist/          # Config loader
│   ├── prisma/               # Schema + migrations
│   └── ...                   # Other shared packages
├── config/
│   └── config.yaml           # Runtime config
└── node_modules/             # Production dependencies
```

---

## Key Design Decisions

1. **Network-per-run isolation** — each test run gets its own Docker network. Services can't interfere with each other across runs.

2. **Sidecar interceptors over shared proxy** — each service gets its own interceptor sidecar, for service-to-service and external traffic. A global interceptor handles requests made by test steps. Mocks apply to both. This avoids a single point of failure and enables per-service traffic capture.

3. **Separation of concerns via modules** — CT ships as one process, but log ingestion and test validation are isolated NestJS modules with narrow public surfaces. This keeps the code organized while avoiding inter-service HTTP overhead.

4. **File-driven test execution** — test steps are written to bind-mounted config files that the test-agent reads. This decouples test configuration from the agent binary.

5. **Dual-path log ingestion** — interceptor sidecars post HTTP logs to both Control Tower (for storage/inspection) and the test-agent (for inline validation). DB and broker proxies do the same. Console logs of services and workers go via GELF UDP to the test-agent, which forwards them to CT; databases' and brokers' are streamed from the Docker API to CT.

6. **Wire protocol proxies over query-execution endpoints** — DB Proxy variants parse each database's native wire protocol (MongoDB OP_MSG, PostgreSQL messages, MySQL packets, Redis RESP) to transparently intercept and log queries. This means applications connect normally to the proxy port with no driver changes, and the proxy forwards traffic unmodified while extracting query text, results, duration, and errors for logging.

7. **Inline assertion validation in test-agent** — the test-agent validates assertions against in-memory logs (HTTP traffic, console output, DB queries) instead of round-tripping through Control Tower. Interceptors POST logs to both CT (for storage/inspection) and the test-agent (for real-time validation). Console logs arrive via GELF UDP. This eliminates HTTP round-trips per assertion, removes database query latency from the validation path, and enables retry logic (polling for expected traffic) without CT involvement. CT's test-validation module now only stores pre-validated results.

---

## Test Agent Internals

The test-agent's assertion engine validates all assertions against a unified **root context** document assembled from buffered logs:

```
{
  request,         // the step's outbound request
  response,        // the step's response
  responseTime,    // response latency in ms
  variables,       // current variable context snapshot
  traffic,         // array of all captured HTTP traffic entries
  consoleLogs,     // array of all console log entries
  dbLogs,          // array of all database log entries
  messageLogs,     // array of all broker message entries
  timeline         // ordered array of all events (traffic + logs)
}
```

The arrays hold what was captured during the step, in the order it happened (logs arrive in any order and are sorted by time): every entry from the step's start on, with no end, since a step is checked before the next one starts (`stepWindowStart`). A `wait` step starts its window at the start of the step before it, so it can assert on traffic that step caused.

When a step is checked (`StepValidator.ValidateStepWithRetry`): it is checked at once and retried every 100 ms while a failure looks like a log that hasn't arrived yet (the action's log, an extract, a count below its target), for up to 5 s. Then, if it has assertions, it settles: once no log has arrived for 300 ms (`settleQuiet`), or 1 s after its action ended (`settleMax`) for a service that logs all the time, it is checked again if anything new arrived. That catches a `count: 0`, an upper bound or a `notExists` that passed only because a call hadn't arrived yet.

### Unified match system

All log types (traffic, console, DB) are asserted through the same generic match system: `match: { path, where, count, as }`. The `path` field selects which array to filter (e.g. `$.traffic`, `$.consoleLogs`), `where` entries filter elements using `$$` as the iterator variable, and matched results are exposed as `$.match` / `$.matches` in assertion paths.

### StepValidator and retry

`StepValidator` owns the validation loop. After executing a step, it validates immediately. If the result looks like logs haven't arrived yet (a "retryable" failure — e.g., zero matches when expecting some, or a pending action log), it polls every 100ms up to a 5-second deadline. This handles the inherent async delay between interceptor log delivery and assertion evaluation.

### Step outcomes

An HTTP step's request is sent again (up to 3 more times, with backoff) only when the test agent can't reach its interceptor, so the request certainly never got to the service. Any response from the service, 5xx included, is the step's result. An `X-Dokkimi-Error` response fails the step without a retry, since the service may have received the request before the connection failed.

A step fails when an assertion fails, when its request couldn't be delivered (`X-Dokkimi-Error`), or when a `dbQuery` fails, unless the step asserts on `$.response.success` or `$.response.error` to test the failure (inside `parallel` a failed query always fails). With `stopOnFailure: false` (on the step, or as the test's default), the failure is recorded, the next steps and tests run, and the test fails at the end. Otherwise the test stops, and so do the tests after it. Waits and loop delays end at the run's deadline (`config.timeoutSeconds`); a loop takes the deadline through its context.

### MatchStack

Nested match blocks push/pop context onto a `MatchStack`. Each push saves the current `$.match` / `$.matches` state and installs the new match result; the deferred pop restores it. This allows match blocks inside loops or nested within other match blocks.

### Variable generation caching

`VariableContext` tracks a generation counter that increments on every `Set`/`Delete`/`Reset`. The `StepValidator` caches resolved assertion blocks keyed by generation — during retry loops, if variables haven't changed between attempts, the resolved blocks are reused instead of re-allocating.
