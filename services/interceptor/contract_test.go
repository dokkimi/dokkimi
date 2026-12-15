package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// requireMatchesContract compares v, marshalled, to shared/contracts/<name>.json
// as JSON. Control Tower's sidecar-payloads.contract.spec.ts runs the same file
// through its DTOs, so a renamed field fails one side.
func requireMatchesContract(t *testing.T, name string, v interface{}) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "shared", "contracts", name+".json"))
	if err != nil {
		t.Fatalf("read contract: %v", err)
	}
	got, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var want, have interface{}
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatalf("parse contract: %v", err)
	}
	if err := json.Unmarshal(got, &have); err != nil {
		t.Fatalf("parse sent body: %v", err)
	}
	if !reflect.DeepEqual(have, want) {
		t.Errorf("sent body does not match contract %s\n got: %s\nwant: %s", name, got, raw)
	}
}

func TestContract_HttpLog(t *testing.T) {
	msg := HttpLogMessage{
		LogID:      "9f2c4e1ab07d3c58",
		InstanceID: "cmi8k2v1x0003s8f4d2q7h9za",
		Method:     "POST",
		URL:        "http://payments-service/v1/charges?idempotent=true",
		StatusCode: new(402),
		RequestBody: map[string]interface{}{
			"orderId": "ord_1042", "amount": 4999, "currency": "usd",
		},
		ResponseBody: map[string]interface{}{"error": "card_declined", "retryable": false},
		RequestHeaders: map[string]interface{}{
			"Content-Type": "application/json",
			"Accept":       []string{"application/json", "text/plain"},
		},
		ResponseHeaders:    map[string]interface{}{"Content-Type": "application/json"},
		IsMocked:           new(false),
		Timestamp:          "2026-12-12T10:15:02.301Z",
		Origin:             new("orders-service"),
		OriginID:           new("item-orders-service"),
		Target:             new("payments-service"),
		TargetID:           new("item-payments-service"),
		RequestSentAt:      new("2026-12-12T10:15:02.250Z"),
		ResponseReceivedAt: new("2026-12-12T10:15:02.299Z"),
	}

	requireMatchesContract(t, "logs-http", msg)
}

func TestContract_TestExecutionLog(t *testing.T) {
	msg := TestExecutionLogMessage{
		InstanceID: "cmi8k2v1x0003s8f4d2q7h9za",
		EventType:  "REQUEST_FAILED",
		Message:    "[orders-service] POST http://payments-service/v1/charges failed",
		Duration:   new(30001),
		Error:      "dial tcp 10.0.3.7:8080: i/o timeout",
		ErrorType:  "timeout",
		Timestamp:  "2026-12-12T10:15:32.251Z",
	}

	requireMatchesContract(t, "logs-test-execution-interceptor", msg)
}
