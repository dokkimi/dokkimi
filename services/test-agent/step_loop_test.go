package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

// A loop in a step loop's body is a step loop with its own action. Before, it
// was run as an assertion loop, and its action never ran
func TestStepLoop_NestedLoopRunsItsAction(t *testing.T) {
	var mu sync.Mutex
	var paths []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		paths = append(paths, r.URL.Path)
		mu.Unlock()
	}))
	defer server.Close()

	executor := NewTestExecutor(server.URL, time.Second, nil, nil)
	step := TestStep{ForEach: &ForEachLoop{
		Items: []interface{}{"a", "b"},
		As:    "x",
		For: &ForLoop{From: 1, To: 2, As: "i",
			Action: &StepAction{Type: "httpRequest", Method: "GET", URL: "svc/{{x}}/{{i}}"}},
	}}
	if _, err := executor.executeStepAt(context.Background(), flatStep{step: step}); err != nil {
		t.Fatalf("step: %v", err)
	}
	want := "[/svc/a/1 /svc/a/2 /svc/b/1 /svc/b/2]"
	if got := fmt.Sprint(paths); got != want {
		t.Errorf("requests %s, want %s", got, want)
	}
}

// What is next to a step's loop runs once, after it, against the last
// response. Before, it was ignored
func TestStepLoop_ExtractNextToTheLoopRunsOnceAfter(t *testing.T) {
	n := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n++
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"n":%d}`, n)
	}))
	defer server.Close()

	executor := NewTestExecutor(server.URL, time.Second, nil, nil)
	step := TestStep{
		Repeat: &RepeatLoop{Count: 3, As: "k",
			Action: &StepAction{Type: "httpRequest", Method: "GET", URL: "svc/n"}},
		// Without a validator, extract reads the raw response
		Extract: map[string]ExtractRule{"last": {Path: "$.body.n"}},
	}
	if _, err := executor.executeStepAt(context.Background(), flatStep{step: step}); err != nil {
		t.Fatalf("step: %v", err)
	}
	if v, _ := executor.varCtx.Get("last"); v != float64(3) {
		t.Errorf("last is %v, want 3", v)
	}
}
