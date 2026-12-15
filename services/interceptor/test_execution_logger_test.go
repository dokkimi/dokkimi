package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// executionEvents sends one request from a service through the interceptor,
// to a service-a at serviceURL, and returns the test execution events Control
// Tower received for it.
func executionEvents(t *testing.T, serviceURL string) []TestExecutionLogMessage {
	t.Helper()
	got := make(chan TestExecutionLogMessage, 10)
	ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var m TestExecutionLogMessage
		if r.URL.Path == "/logs/test-execution" && json.NewDecoder(r.Body).Decode(&m) == nil {
			got <- m
		}
	}))
	defer ct.Close()

	cfg := &Config{Namespace: "inst-1", Origin: "orders-service"}
	cache := NewMockCache(5 * time.Minute)
	cache.SetUrlMap(UrlMap{"service-a": ServiceInfo{Scheme: "http", URL: serviceURL, Name: "service-a"}})
	proxy := NewProxyService(cfg, NewMockManager(cache, cfg.Origin), cache.GetUrlMap)
	testLogger := NewTestExecutionLogger(ct.URL, cfg.Namespace, nil)
	defer testLogger.Stop()

	handleRequest(httptest.NewRecorder(), httptest.NewRequest("POST", "http://service-a/orders", strings.NewReader(`{"sku":"A1"}`)), proxy, nil, testLogger, cache, cfg)

	var events []TestExecutionLogMessage
	for len(events) < 2 {
		select {
		case m := <-got:
			events = append(events, m)
		case <-time.After(5 * time.Second):
			t.Fatalf("got %d events, want 2: %+v", len(events), events)
		}
	}
	return events
}

// A request the service makes is reported as started, then completed with
// its status and duration.
func TestHandleRequest_ReportsRequestStartedAndCompleted(t *testing.T) {
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
	}))
	defer service.Close()

	events := executionEvents(t, service.URL)
	started, done := events[0], events[1]
	if started.EventType != "REQUEST_STARTED" || started.Message != "[orders-service] POST service-a/orders" || started.InstanceID != "inst-1" {
		t.Errorf("started event %+v", started)
	}
	if done.EventType != "REQUEST_COMPLETED" || done.Message != "[orders-service] POST service-a/orders → 201" || done.Duration == nil || done.Error != "" {
		t.Errorf("completed event %+v", done)
	}
}

// A request that can't be delivered is reported as failed, with the error
// and its kind.
func TestHandleRequest_ReportsRequestFailed(t *testing.T) {
	events := executionEvents(t, "http://127.0.0.1:1")
	failed := events[1]
	if failed.EventType != "REQUEST_FAILED" || failed.Message != "[orders-service] POST service-a/orders failed" ||
		failed.ErrorType != "network" || !strings.Contains(failed.Error, "connection refused") {
		t.Errorf("failed event %+v", failed)
	}
}

func TestClassifyError(t *testing.T) {
	for msg, want := range map[string]string{
		`Post "http://service-a/x": dial tcp 10.0.0.4:80: i/o timeout`: "timeout",
		"context deadline exceeded (Client.Timeout exceeded)":          "timeout",
		"dial tcp 127.0.0.1:1: connect: connection refused":            "network",
		"dial tcp: lookup service-b on 127.0.0.11:53: no such host":    "network",
		"context canceled":             "context_canceled",
		`no service named "service-b"`: "unknown",
	} {
		if got := classifyError(msg); got != want {
			t.Errorf("%q: got %s, want %s", msg, got, want)
		}
	}
}
