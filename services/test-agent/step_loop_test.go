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

// pollingServer fails its first `failing` requests (the interceptor couldn't
// deliver them), then answers {"ready": true}
func pollingServer(failing int) *httptest.Server {
	var mu sync.Mutex
	n := 0
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		n++
		calls := n
		mu.Unlock()
		if calls <= failing {
			w.Header().Set(dokkimiErrorHeader, "true")
			w.WriteHeader(http.StatusBadGateway)
			fmt.Fprint(w, "service not ready")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"ready":true}`)
	}))
}

func pollStep(stopOnFailure bool) TestStep {
	return TestStep{
		StopOnFailure: &stopOnFailure,
		Repeat: &RepeatLoop{Count: 5, As: "k",
			Until:  []Assertion{{Path: "$.response.body.ready", Operator: "eq", Value: true}},
			Action: &StepAction{Type: "httpRequest", Method: "GET", URL: "svc/status"}},
	}
}

// Polling that fails, then meets until, passes whatever stopOnFailure is.
// Before, with stopOnFailure false, each failed poll failed the test
func TestStepLoop_UntilMetAfterFailedPollsPasses(t *testing.T) {
	for _, stop := range []bool{true, false} {
		server := pollingServer(2)
		executor := NewTestExecutor(server.URL, time.Second, nil, nil)
		_, err := executor.executeStepAt(context.Background(), flatStep{step: pollStep(stop)})
		server.Close()
		if err != nil || len(executor.continuedFailures) > 0 {
			t.Errorf("stopOnFailure %v: err %v, failures %v", stop, err, executor.continuedFailures)
		}
	}
}

// When the last poll fails, stopOnFailure false records it and goes on.
// Before, it stopped the test
func TestStepLoop_UntilEndingOnAFailedPoll(t *testing.T) {
	server := pollingServer(99)
	defer server.Close()

	executor := NewTestExecutor(server.URL, time.Second, nil, nil)
	if _, err := executor.executeStepAt(context.Background(), flatStep{step: pollStep(false)}); err != nil {
		t.Errorf("stopOnFailure false: the step stopped the test: %v", err)
	}
	if len(executor.continuedFailures) != 1 {
		t.Errorf("want one recorded failure, got %v", executor.continuedFailures)
	}

	executor = NewTestExecutor(server.URL, time.Second, nil, nil)
	if _, err := executor.executeStepAt(context.Background(), flatStep{step: pollStep(true)}); err == nil {
		t.Error("stopOnFailure true: want the step to fail")
	}
}
