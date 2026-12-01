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

	got := make(chan string, 2)
	ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.URL.Path + " " + r.Header.Get("Authorization")
	}))
	defer ct.Close()

	logger := &QueryLogger{logEndpointURL: ct.URL, httpClient: &http.Client{Timeout: time.Second}}
	logger.sendLog(DatabaseLogMessage{InstanceID: "i"})
	if g := <-got; g != "/logs/database Bearer inst.secret" {
		t.Fatalf("log request: %q", g)
	}

	h := &HealthChecker{config: &Config{ControlTowerURL: ct.URL}, httpClient: &http.Client{Timeout: time.Second}}
	h.sendStatusUpdate(HealthStatusUpdate{InstanceID: "i"})
	if g := <-got; g != "/health/status Bearer inst.secret" {
		t.Fatalf("health request: %q", g)
	}
}

func TestNoTokenWithoutTheVariable(t *testing.T) {
	old := ctToken
	ctToken = ""
	defer func() { ctToken = old }()
	req := httptest.NewRequest(http.MethodPost, "http://ct/logs/database", nil)
	setCTAuth(req)
	if h := req.Header.Get("Authorization"); h != "" {
		t.Fatalf("Authorization = %q", h)
	}
}
