package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// requireMatchesContract compares a sent body, as JSON, to
// shared/contracts/<name>.json. Control Tower's sidecar-payloads.contract.spec.ts
// runs the same file through its DTOs, so a renamed field fails one side.
func requireMatchesContract(t *testing.T, name string, got []byte) {
	t.Helper()
	raw := readContract(t, name)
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

func readContract(t *testing.T, name string) []byte {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "shared", "contracts", name+".json"))
	if err != nil {
		t.Fatalf("read contract: %v", err)
	}
	return raw
}

func contractJSON(t *testing.T, v interface{}) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	return b
}

func TestContract_TestComplete(t *testing.T) {
	var body []byte
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	err := NewCompletionNotifier(server.URL, nil).NotifyCompletion(
		"cmi8k2v1x0003s8f4d2q7h9za",
		"failure",
		"Step 2 (POST /orders): expected response.status to equal 201, got 500",
		[]StepExecution{
			{StepIndex: 0, StartTime: "2026-12-12T10:15:02.114Z", EndTime: "2026-12-12T10:15:02.387Z"},
			{StepIndex: 1, StartTime: "2026-12-12T10:15:02.390Z", EndTime: "2026-12-12T10:15:03.021Z"},
		},
	)
	if err != nil {
		t.Fatalf("NotifyCompletion: %v", err)
	}

	requireMatchesContract(t, "test-complete", body)
}

func TestContract_TestExecutionLog(t *testing.T) {
	msg := TestExecutionLogMessage{
		InstanceID:     "cmi8k2v1x0003s8f4d2q7h9za",
		EventType:      "UI_SUBSTEP_FAILED",
		Message:        "click #submit-order: element not found",
		StepIndex:      new(3),
		SubActionIndex: new(1),
		SubStepIndex:   new(2),
		ActionType:     "click",
		Selector:       "#submit-order",
		Duration:       new(5012),
		Error:          "click #submit-order: element not found",
		ErrorType:      "timeout",
		Variables:      map[string]interface{}{"orderId": "ord_1042", "total": 4999},
		Timestamp:      "2026-12-12T10:15:08.402Z",
	}

	requireMatchesContract(t, "logs-test-execution", contractJSON(t, msg))
}

func TestContract_TestValidationLog(t *testing.T) {
	report := ValidationReport{
		InstanceID: "cmi8k2v1x0003s8f4d2q7h9za",
		StepIndex:  1,
		Passed:     false,
		Assertions: []ValidationReportResult{
			{Path: "response.status", Operator: "eq", Passed: false, Expected: 201, Actual: 500, Error: "expected 500 to equal 201", BlockIndex: 0, ResultKind: "field"},
			{Path: "response.body.items", Operator: "gte", Passed: true, Expected: 1, Actual: 3, BlockIndex: 1, ResultKind: "count"},
		},
	}

	requireMatchesContract(t, "logs-test-validation", contractJSON(t, report))
}

// The test-agent also receives the interceptor's and db-proxy's logs
// (dual-write for inline validation). Decoding drops unknown fields silently,
// so a renamed tag here only shows up as a field missing after a round trip.
func TestContract_ReceivedSidecarLogsKeepEveryField(t *testing.T) {
	tests := []struct {
		contract string
		into     interface{}
	}{
		{"logs-http", &HttpLogMessage{}},
		{"logs-database", &DatabaseLogMessage{}},
	}
	for _, tt := range tests {
		t.Run(tt.contract, func(t *testing.T) {
			if err := json.Unmarshal(readContract(t, tt.contract), tt.into); err != nil {
				t.Fatalf("decode: %v", err)
			}

			requireMatchesContract(t, tt.contract, contractJSON(t, tt.into))
		})
	}
}
