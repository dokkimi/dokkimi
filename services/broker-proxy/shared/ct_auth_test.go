package shared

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
	record := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.URL.Path + " " + r.Header.Get("Authorization")
	})
	ct := httptest.NewServer(record)
	defer ct.Close()
	agent := httptest.NewServer(record)
	defer agent.Close()

	logger := &MessageLogger{logEndpointURL: ct.URL, httpClient: &http.Client{Timeout: time.Second}}
	logger.sendLog(MessageLogMessage{InstanceID: "i"})
	if g := <-got; g != "/logs/message Bearer inst.secret" {
		t.Fatalf("log request: %q", g)
	}

	h := &HealthChecker{
		config:     &Config{ControlTowerURL: ct.URL, TestAgentURL: agent.URL},
		httpClient: &http.Client{Timeout: time.Second},
	}
	h.sendStatusUpdate(HealthStatusUpdate{InstanceID: "i"})
	if g := <-got; g != "/health/status Bearer inst.secret" {
		t.Fatalf("health request to Control Tower: %q", g)
	}

	// The test agent's copy never gets Control Tower's token
	h.sendStatusUpdateToTestAgent(HealthStatusUpdate{InstanceID: "i"})
	if g := <-got; g != "/health/status " {
		t.Fatalf("health request to the test agent: %q", g)
	}
}
