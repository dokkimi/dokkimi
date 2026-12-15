# Sidecar ↔ Control Tower contracts

Each JSON file is one request body a Go sidecar POSTs to Control Tower.
Both sides test against the same file, so renaming a field on one side
fails a test instead of a run.

| File                                   | Endpoint                | Go sender (test)                        |
| -------------------------------------- | ----------------------- | --------------------------------------- |
| `test-complete.json`                   | `/test-complete`        | test-agent `TestCompletionNotification` |
| `logs-http.json`                       | `/logs/http`            | interceptor `HttpLogMessage`            |
| `logs-database.json`                   | `/logs/database`        | db-proxy/shared `DatabaseLogMessage`    |
| `logs-test-execution.json`             | `/logs/test-execution`  | test-agent `TestExecutionLogMessage`    |
| `logs-test-execution-interceptor.json` | `/logs/test-execution`  | interceptor `TestExecutionLogMessage`   |
| `logs-test-validation.json`            | `/logs/test-validation` | test-agent `ValidationReport`           |

- Go side (`contract_test.go` in `services/test-agent`, `services/interceptor`,
  `services/db-proxy/shared`): builds the struct with the file's values,
  marshals it, and compares the JSON. The test-agent also decodes
  `logs-http.json` and `logs-database.json` into its own receiving structs
  (the sidecars dual-write to it) and checks no field is lost.
- Control Tower side (`services/control-tower/src/sidecar-payloads.contract.spec.ts`):
  runs each file through `ValidationPipe`, configured as in `main.ts`, with the
  endpoint's DTO, and expects it accepted with every field kept.

When a payload changes on purpose, change the file and both sides.
