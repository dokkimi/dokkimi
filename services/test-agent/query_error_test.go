package main

import (
	"testing"
	"time"
)

// Before, a successful query's error was "", so `notExists` on it failed
func TestSuccessfulQueryHasNoError(t *testing.T) {
	ok := &DatabaseLogMessage{Success: true, Timestamp: time.Now().Format(time.RFC3339Nano)}
	failed := &DatabaseLogMessage{Success: false, Error: "relation \"x\" does not exist", Timestamp: ok.Timestamp}

	doc := AssembleDbDocument(ok)
	if doc["error"] != nil {
		t.Errorf("$.response.error = %#v, want null", doc["error"])
	}
	r := ValidateAssertion(Assertion{Path: "$.response.error", Operator: "notExists"}, map[string]interface{}{"response": doc})
	if !r.Passed {
		t.Errorf("notExists on a successful query's error failed: %+v", r)
	}
	if got := AssembleDbDocument(failed)["error"]; got != failed.Error {
		t.Errorf("a failed query's error = %#v, want its message", got)
	}

	list, _ := assembleDbLogList([]DatabaseLogMessage{*ok}, StepExecution{
		StartTime: time.Now().Add(-time.Second).Format(time.RFC3339Nano),
		EndTime:   time.Now().Add(time.Second).Format(time.RFC3339Nano),
	})
	if len(list) != 1 {
		t.Fatalf("got %d list entries", len(list))
	}
	result := list[0].(map[string]interface{})["result"].(map[string]interface{})
	if result["error"] != nil {
		t.Errorf("$.dbLogs[0].result.error = %#v, want null", result["error"])
	}
}
