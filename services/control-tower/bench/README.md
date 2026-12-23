# Control Tower load benchmark

Measures how Control Tower holds up while sidecars send it log records, with
and without disk contention. Each trial starts its own Control Tower from
`dist/` on a new database in a temp directory and on its own port, so a running
daemon is untouched.

```bash
yarn workspace control-tower build
cd services/control-tower
node bench/run.mjs --kind console --rate 1000 --seconds 30 --pressure 4 --probe
```

| Option        | Default   | Meaning                                                                                             |
| ------------- | --------- | --------------------------------------------------------------------------------------------------- |
| `--kind`      | `console` | `console`, `http`, `database` or `test-execution`                                                   |
| `--rate`      | `1000`    | records offered per second, over all instances                                                      |
| `--seconds`   | `30`      | how long to offer them                                                                              |
| `--pressure`  | `0`       | processes doing write+fsync on the same disk, like the Docker VM's databases during a large run     |
| `--probe`     | off       | also call `/health` from a container over `host.docker.internal`, the sidecars' path (needs Docker) |
| `--instances` | `13`      | stub instances the records belong to                                                                |
| `--port`      | `19101`   | Control Tower's port for the trial                                                                  |
| `--keep`      | off       | keep the temp directory (database, `ct.log`)                                                        |

`BENCH_LOG_FILE=/dev/null` sends Control Tower's own log elsewhere, to tell
its log writes apart from its database writes.

The senders behave like the test agent's forwarder: 8 per instance, a
256-record queue that drops when full, and a retry after `Retry-After` on 429
or 503.

What the result means:

- `delivered` / `deliveredPerSec`: records Control Tower accepted.
- `queueDrops`: records the senders dropped because their queue was full,
  because Control Tower wasn't answering fast enough.
- `stored`: records readable through the log endpoints afterwards.
- `healthMs`: `/health` latency from the host, sampled every 250 ms.
- `containerProbe`: `/health` calls from a container that succeeded or failed.

## Baseline (before the database workers)

MacBook, `main` at a42bbad, fresh database, 13 instances, 30 s, 1,000
records/s offered, `--pressure 4 --probe`:

| Kind    | Delivered/s | Queue drops | Stored | POST p50 / p99    | Health p50 / max | Container probe |
| ------- | ----------- | ----------- | ------ | ----------------- | ---------------- | --------------- |
| console | 119         | 23,667      | 3,697  | 20 ms / 10,002 ms | 38 ms / 6,104 ms | 0 of 3 OK       |
| http    | 117         | 23,657      | 3,632  | 32 ms / 10,003 ms | 64 ms / 5,873 ms | 0 of 7 OK       |

Without disk pressure the same 1,000/s is delivered and stored in full, with
health p99 84 ms. Every record is its own transaction and disk sync on Control
Tower's main thread, so when the disk is busy each sync takes tens of
milliseconds and Control Tower can't answer anything in between.
