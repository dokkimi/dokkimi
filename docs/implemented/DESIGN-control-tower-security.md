# Design: Control Tower security

Implemented in v0.6.0. K1, K2 and K3 are the three parts: file paths, tokens, and CORS.

## The problem

Control Tower listens on `127.0.0.1:19001` and no route asks who is calling. Its routes start runs from any definition (images, mounts, environment), stop and clean up runs, and read and write run storage. Starting containers of the caller's choosing amounts to running code on the machine.

### Who K stops

| Caller                                                                                                                        | Today                                                                                                                                                                                                                                         | After K                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Web pages in your browser                                                                                                     | Can send requests to `localhost`. With `allowAnyLocalhost: true`, a page served from `localhost:<any port>` can read the replies. A page that rebinds its own hostname to `127.0.0.1` (DNS rebinding) is same-origin and needs no CORS at all | Stopped (K2, K3, Host check)                                                                                                       |
| The services under test, in the same Docker VM as the sidecars                                                                | Reach Control Tower the same way the sidecars do                                                                                                                                                                                              | Stopped: they never see a token (K2)                                                                                               |
| Processes of other users on the machine                                                                                       | Reach the port                                                                                                                                                                                                                                | Stopped: they can't read the token file (K2)                                                                                       |
| Other machines on the network, when Control Tower binds `0.0.0.0` (needed on Linux so containers can reach it, and set in CI) | Reach the port                                                                                                                                                                                                                                | Stopped: they have no token (K2)                                                                                                   |
| Your own processes                                                                                                            | Reach the port                                                                                                                                                                                                                                | **Not stopped.** They can read the token file, and they can run `docker` directly anyway, which gives the same power. Out of scope |

On Windows, mode 0600 does nothing; the token file relies on the user profile's permissions, which are per-user by default.

K1 closes the file paths, K2 the routes, K3 the browser.

## K1: paths stay inside their folder

### What is already safe

Init files, mount files, artifacts and baseline writes (`persistBaseline`) take only the file's base name, replace unusual characters, and refuse a path outside their folder.

### What is not

| Path                                                       | Built from                                                           | Risk                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A run's folder, `~/.dokkimi/runs/<projectPath>/<time>`     | `projectPath` in the request to create a run                         | `projectRunsDir` strips the leading `/` from the raw string, so `/a/../../..` (absolute, but leaving `runs` after normalising) points the folder anywhere. `deleteRunDir` then removes it recursively when the run is cleaned up |
| A definition's folder, `…/snapshots/<definition name>`     | The definition's `name`, which the validator allows to be any string | `../x` writes outside the run                                                                                                                                                                                                    |
| `…/db-init-files/<item name>`, `…/mount-files/<item name>` | Item names, which the validator checks but Control Tower doesn't     | Writes outside the run when sent to Control Tower directly                                                                                                                                                                       |
| `baselinePath(instanceId, name)`                           | A screenshot name                                                    | Reads `<anything>.png` outside the folder; `persistBaseline` checks, `baselinePath` doesn't                                                                                                                                      |
| `GET /init-files/:instanceId/:itemName`                    | The item name in the URL (Express decodes `%2F`)                     | Sends any folder back as a tar file. Nothing calls this route                                                                                                                                                                    |

### Design

- **One helper.** A `pathInside(base, ...parts)` in the storage service resolves the path and throws unless it is strictly inside `base`; `base` itself is refused. Every path built from a request or definition value goes through it, including the existing checks, which it replaces. `baselinePath` and `persistBaseline` both build their path with it.
- **Run folder.**
  - **No `projectPath`:** kept as today. A definition outside any `.dokkimi/` folder is sent without one, and its runs go to `~/.dokkimi/runs/<time>`.
  - **With a `projectPath`:** it must be absolute. Control Tower normalises it first, then strips the leading separator or drive.
  - **Both cases:** the run's folder, `…/runs/<project>/<time>`, must be strictly inside `~/.dokkimi/runs`.
  - **Cleanup:** `deleteRunDir` checks the same before removing anything.
- **Names are checked where they arrive.** Control Tower's DTOs check item names with the validator's `ITEM_NAME_RE`. Definition names can't be only dots (`.`, `..`), or contain `/`, `\` or control characters: with no separator, only an all-dots name points outside its folder. The validator gets the same definition-name rule, so it fails at `dokkimi validate` and not only at run time.
- **Remove `GET /init-files`.** It has no callers.

## K2: two tokens

|         | Daemon token                                                                                           | Instance token                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Made    | By Control Tower when it starts: 32 random bytes                                                       | By Control Tower when it creates a definition's containers. One per definition in a run, since each definition has its own sidecars and network   |
| Form    | The secret                                                                                             | `<instanceId>.<secret>`, so the guard looks up the instance by ID and then compares only the secret                                               |
| Kept    | Written to `~/.dokkimi/ct-token` (mode 0600, written atomically) before Control Tower starts listening | In memory, mapped from instance ID to secret. Dropped when the instance ends. A daemon restart already orphans running instances                  |
| Held by | The CLI and the MCP server, which read the file on each connection. Never put in a container           | That instance's sidecars only, in their environment (`DOKKIMI_TOKEN`)                                                                             |
| Allows  | Every route                                                                                            | Only the sidecar routes: the six `POST /logs/*`, `POST /health/status`, `POST /test-complete`, `POST /artifacts`, `POST /instances/:id/run-stage` |

### The guard

- **One global guard in Control Tower.**
  - **The token:** it reads `Authorization: Bearer <token>`. Both kinds are compared in constant time (`timingSafeEqual`): the instance token is found by its ID, so the lookup itself never compares secrets.
  - **The host:** it refuses a request whose `Host` header isn't an allowed host (with the port), before anything else. That stops DNS rebinding, where a page's own hostname points at `127.0.0.1`. Allowed:
    - `localhost`, `127.0.0.1` and `host.docker.internal`
    - `0.0.0.0`: CI and the GitHub Action set `CONTROL_TOWER_HOST: 0.0.0.0`, and the CLI calls that host as it is (`buildServiceUrl`). It is safe to allow: a rebinding page sends its own hostname, never `0.0.0.0`, and a page that calls `0.0.0.0` directly is cross-origin, so CORS still applies
    - the configured `CONTROL_TOWER_HOST`
    - any IP address: the interceptor checks a service's health at its container IP, so Control Tower run as a Dokkimi service sees `Host: 172.18.0.x`. Safe: rebinding needs a hostname the attacker controls, and a page calling an IP is cross-origin
    - the names in `DOKKIMI_CT_ALLOWED_HOSTS` (comma-separated). A Control Tower run as a container sets this to its own name; the integration set's is `control-tower`
- **Open:** `GET /health` only.
- **Daemon token:** any route. On sidecar routes the body names the instance, as today. The control-tower integration set relies on this: it posts logs for made-up instances.
- **Instance token:** only routes marked as sidecar routes, with a decorator. The guard puts the token's instance on the request, and the sidecar routes use that instance, not the body's:
  - **The five log routes and artifacts:** they take the instance from the token.
  - **`/logs/console`:** it accepts an array, so the instance is set on every entry, not once per request.
  - **`/test-complete`:** it names its instance as `testRunId`, which is the instance ID under another name (`docker-deploy-config.service.ts:78`); it takes it from the token too.
  - **`/instances/:id/run-stage`:** it checks the ID in the path matches the token's.
  - **Item IDs:** the log bodies for http, console, raw console, database and message, and `/health/status`, also carry an `instanceItemId`. Each is checked to belong to the token's instance, and a request naming another instance's item is refused.
- **Anything else** gets `401`, with no detail.

### `GET /health`

- **Without a token:** it returns only `service` (so a caller can tell it's Control Tower) and whether the daemon is up and ready. No version, no details. This keeps what a page reading the open route learns to "this is Control Tower, and it's up".
- **With the daemon token:** everything else, the version included: concurrency, checks, active run.
- **The service manager needs the token.** It reads `version`, `concurrency` and `activeRun` (`service-manager/index.ts:96-106`) to decide whether to restart a daemon, so `checkHealth` in `environment.ts` sends it. Without it, every daemon would show version `(unknown)` and be restarted on each command.
- **No race:** the token file is written before Control Tower listens, so anything that gets a connection can read it.
- **Also send it:** `dokkimi status` and `doctor`.

### Where the daemon token comes from

- **`DOKKIMI_CT_TOKEN` set:** its value is the daemon token, and no file is written. That's the case in a container (the integration set, the cloud image), where nobody could read a file. The control-tower definitions set it in Control Tower's environment, and send it in their steps' headers.
- **Otherwise:** Control Tower generates it and writes the file. That includes binding `0.0.0.0`, which is a normal local setup on Linux, and in CI: the CLI runs on the same machine and reads the file.
- **Fails closed:** a Control Tower in a container started without the variable writes a file nobody reads. Every caller then gets `401`, so it fails closed, not open.

### Callers

| Caller                                                                    | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI                                                                       | One helper in `cli-utils.ts` reads the token file and adds the header; `fetchJson`, `fetchJsonOrThrow` and `fetchPostWithError` use it. That covers `run`, `run-executor`, `run-helpers`, `run-picker`, `run-display`, `ci-display`, `junit`, `status`, `dump`, `stop` and `clean`. `baseline-upload.ts` and `baselines-ops.ts` call `fetch` themselves and get the same helper. After starting the daemon, the CLI waits for `/health` and then reads the file |
| MCP: `ct-client.ts`                                                       | Same helper                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Service manager: `environment.ts`                                         | `checkHealth` sends the token: the daemon restart check reads the version, concurrency and active run. It starts the daemon as today                                                                                                                                                                                                                                                                                                                            |
| VS Code extension                                                         | None: it runs the CLI and never calls Control Tower                                                                                                                                                                                                                                                                                                                                                                                                             |
| Go sidecars: interceptor, test agent, four DB proxies, two broker proxies | Each sidecar's client to Control Tower adds the header from `DOKKIMI_TOKEN`                                                                                                                                                                                                                                                                                                                                                                                     |
| `go-service-env.builder.ts`                                               | Adds `DOKKIMI_TOKEN` to each sidecar's environment                                                                                                                                                                                                                                                                                                                                                                                                              |

### Out of scope

- **Your own processes.** See "Who K stops".
- **The test agent's own HTTP server** (`/logs/*` from interceptors; `/execute`, which could re-run the tests, has since been removed) is reachable by the services under test inside the VM. At worst they could falsify that instance's own results; they can't reach the machine. Noted for later.

## K3: CORS

No browser app calls Control Tower: there's no web UI, and `allowAnyLocalhost` dates from the first commit.

- Remove `allowAnyLocalhost`.
- Default `cors.origins` to empty, so no page may read replies.
- The setting stays for anyone who needs an origin.

K2 already stops a page acting, because a page can't send the `Authorization` header to another origin without Control Tower allowing it. The Host check covers the one way around CORS, rebinding.

## Tests

| Area       | Tests                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1         | `pathInside`, including that `base` itself is refused. `projectPath`: missing goes to `runs/<time>`; a relative one is refused; `/a/../../..` is refused. Definition names with `..` or `/` are rejected by the DTO and the validator. `deleteRunDir` refuses a folder outside `runs`. `baselinePath` refuses `../x`. The init-files route is gone                                                                               |
| K2 guard   | No token → 401. A wrong secret → 401. A `Host` that isn't local → refused. Daemon token → any route. Instance token: a non-sidecar route → 401. Its own instance is accepted, and another instance's ID in the body is replaced by its own, including every entry of a console array and `testRunId`. An item from another instance, in a log body or `/health/status`, is refused. A token stops working when its instance ends |
| K2 health  | Without a token, only `service` and up/ready; with the daemon token, full details and the version. The service manager reads the version with the token, and doesn't restart a daemon of the same version                                                                                                                                                                                                                        |
| K2 startup | With `DOKKIMI_CT_TOKEN` → no file is written, and the variable's value is the daemon token. Without it, bound to `0.0.0.0` → the file is written and the CLI works. `DOKKIMI_CT_ALLOWED_HOSTS=control-tower` lets `Host: control-tower` through                                                                                                                                                                                  |
| K2 callers | CLI and MCP helpers send the header from the file. Each Go sidecar client sends `DOKKIMI_TOKEN`                                                                                                                                                                                                                                                                                                                                  |
| K3         | A request with `Origin: http://localhost:1234` gets no CORS headers                                                                                                                                                                                                                                                                                                                                                              |
| Host       | A CLI run with `CONTROL_TOWER_HOST=0.0.0.0` works (CI, the GitHub Action). `Host: evil.example` is refused                                                                                                                                                                                                                                                                                                                       |
| Real runs  | Isolated copy: every definition set passes, with the token required. `curl` without a token gets 401 on `POST /runs`. A container in a run calling `POST /runs` with its sidecar's token gets 401. A request with `Host: evil.example` is refused                                                                                                                                                                                |

## Release

- The release notes say what changed, credit the reporter, and say:
  - anything calling Control Tower directly now needs the token from `~/.dokkimi/ct-token`;
  - CORS no longer allows localhost by default.
- The security advisory is published after the release.

## Decisions

### Remote Control Tower: supported

`service-manager/index.ts:63-91` supports a remote Control Tower: if `CONTROL_TOWER_HOST` names another host that answers healthy, the CLI uses it and starts no daemon (#32).

- **The token.** The CLI, MCP and service manager read `DOKKIMI_CT_TOKEN` first and fall back to `~/.dokkimi/ct-token`. Both sides set the same value: the remote Control Tower so it uses it and writes no file, and the clients so they send it.
- **The Host check.** The Host check runs on the remote Control Tower, against its own configuration. A remote Control Tower is set up with its reachable address as `CONTROL_TOWER_HOST`, or lists that address in `DOKKIMI_CT_ALLOWED_HOSTS` when it binds `0.0.0.0`.
- **Plain HTTP.** The token crosses the network in clear text, as all of remote mode's traffic already does.

### Names

`~/.dokkimi/ct-token` (the file), `DOKKIMI_CT_TOKEN` (a set daemon token, read by Control Tower and its clients), `DOKKIMI_TOKEN` (an instance token, in sidecars) and `DOKKIMI_CT_ALLOWED_HOSTS`.

### `/health`

The open `/health` returns `service` and up/ready, no version.
