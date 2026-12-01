package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestCTRequestsCarryTheInstanceToken(t *testing.T) {
	old := ctToken
	ctToken = "inst.secret"
	defer func() { ctToken = old }()

	got := make(chan string, 3)
	ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.URL.Path + " " + r.Header.Get("Authorization")
	}))
	defer ct.Close()
	client := &http.Client{Timeout: time.Second}

	logger := &Logger{logEndpointURL: ct.URL, httpClient: client}
	logger.sendLog(HttpLogMessage{InstanceID: "i"})
	if g := <-got; g != "/logs/http Bearer inst.secret" {
		t.Fatalf("http log: %q", g)
	}

	execLogger := &TestExecutionLogger{logEndpointURL: ct.URL, httpClient: client}
	execLogger.send(TestExecutionLogMessage{InstanceID: "i"})
	if g := <-got; g != "/logs/test-execution Bearer inst.secret" {
		t.Fatalf("test-execution log: %q", g)
	}

	h := &HealthChecker{config: &HealthConfig{ControlTowerURL: ct.URL}, httpClient: client}
	h.sendStatusUpdate(HealthStatusUpdate{InstanceID: "i"})
	if g := <-got; g != "/health/status Bearer inst.secret" {
		t.Fatalf("health status: %q", g)
	}
}
