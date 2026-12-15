package main

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestNewHealthChecker(t *testing.T) {
	tests := []struct {
		name   string
		config *HealthConfig
		want   bool
	}{
		{
			name: "valid config returns checker",
			config: &HealthConfig{
				HealthCheckEndpoint: "/health",
				ServicePort:         "8080",
				InstanceItemName:    "item-123",
				InstanceID:          "namespace-123",
				ControlTowerURL:     "http://localhost:3002",
				CheckTimeout:        5 * time.Second,
			},
			want: true,
		},
		{
			name: "missing health check endpoint returns nil",
			config: &HealthConfig{
				ServicePort:      "8080",
				InstanceItemName: "item-123",
				InstanceID:       "namespace-123",
				ControlTowerURL:  "http://localhost:3002",
			},
			want: false,
		},
		{
			name: "missing service port returns nil",
			config: &HealthConfig{
				HealthCheckEndpoint: "/health",
				InstanceItemName:    "item-123",
				InstanceID:          "namespace-123",
				ControlTowerURL:     "http://localhost:3002",
			},
			want: false,
		},
		{
			name: "missing namespace item ID returns nil",
			config: &HealthConfig{
				HealthCheckEndpoint: "/health",
				ServicePort:         "8080",
				InstanceID:          "namespace-123",
				ControlTowerURL:     "http://localhost:3002",
			},
			want: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			checker := NewHealthChecker(tt.config, nil)
			if (checker != nil) != tt.want {
				t.Errorf("NewHealthChecker() = %v, want non-nil: %v", checker, tt.want)
			}
		})
	}
}

func TestHealthChecker_getCheckInterval(t *testing.T) {
	cfg := &HealthConfig{
		HealthCheckEndpoint: "/health",
		ServicePort:         "8080",
		InstanceItemName:    "item-123",
		InstanceID:          "namespace-123",
		ControlTowerURL:     "http://localhost:3002",
		CheckTimeout:        5 * time.Second,
	}

	checker := NewHealthChecker(cfg, nil)
	if checker == nil {
		t.Fatal("NewHealthChecker returned nil")
	}

	tests := []struct {
		name  string
		state HealthState
		want  time.Duration
	}{
		{
			name:  "booting state returns 1-2s interval",
			state: StateBooting,
			want:  1500 * time.Millisecond,
		},
		{
			name:  "healthy state returns 10-30s interval",
			state: StateHealthy,
			want:  20 * time.Second,
		},
		{
			name:  "unhealthy state returns 1-2s interval",
			state: StateUnhealthy,
			want:  1500 * time.Millisecond,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			checker.state = tt.state
			got := checker.getCheckInterval()
			if got != tt.want {
				t.Errorf("getCheckInterval() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestHealthChecker_checkHealth(t *testing.T) {
	tests := []struct {
		name           string
		endpoint       string
		statusCode     int
		wantReady      bool
		wantStatusCode int
		wantErr        bool
	}{
		{
			name:           "200 OK returns ready",
			endpoint:       "/health",
			statusCode:     http.StatusOK,
			wantReady:      true,
			wantStatusCode: http.StatusOK,
			wantErr:        false,
		},
		{
			name:           "404 Not Found returns not ready",
			endpoint:       "/nonexistent",
			statusCode:     http.StatusNotFound,
			wantReady:      false,
			wantStatusCode: http.StatusNotFound,
			wantErr:        false,
		},
		{
			name:           "500 Internal Server Error returns not ready",
			endpoint:       "/error",
			statusCode:     http.StatusInternalServerError,
			wantReady:      false,
			wantStatusCode: http.StatusInternalServerError,
			wantErr:        false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Each subtest gets its own httptest server bound to 127.0.0.1.
			// Leaving DNSIP empty makes checkHealth treat Origin as a direct
			// hostname instead of resolving via Docker DNS.
			testServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tt.statusCode)
			}))
			defer testServer.Close()

			host, port, err := splitHostPort(testServer.URL)
			if err != nil {
				t.Fatalf("failed to parse test server URL %q: %v", testServer.URL, err)
			}

			checker := NewHealthChecker(&HealthConfig{
				HealthCheckEndpoint: tt.endpoint,
				ServicePort:         port,
				InstanceItemName:    "item-123",
				InstanceID:          "namespace-123",
				ControlTowerURL:     "http://localhost:3002",
				CheckTimeout:        5 * time.Second,
				Origin:              host,
			}, nil)
			if checker == nil {
				t.Fatal("NewHealthChecker returned nil")
			}

			ready, statusCode, err := checker.checkHealth()

			if (err != nil) != tt.wantErr {
				t.Errorf("checkHealth() error = %v, wantErr %v", err, tt.wantErr)
				return
			}
			if ready != tt.wantReady {
				t.Errorf("checkHealth() ready = %v, want %v", ready, tt.wantReady)
			}
			if statusCode != tt.wantStatusCode {
				t.Errorf("checkHealth() statusCode = %v, want %v", statusCode, tt.wantStatusCode)
			}
		})
	}
}

// splitHostPort extracts host and port from a URL like "http://127.0.0.1:12345".
func splitHostPort(rawURL string) (string, string, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return "", "", err
	}
	return u.Hostname(), u.Port(), nil
}

func TestHealthChecker_checkHealth_TCP(t *testing.T) {
	// Start a raw TCP listener to simulate a non-HTTP service like Kafka
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("failed to start TCP listener: %v", err)
	}
	defer listener.Close()

	_, port, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatalf("failed to parse listener address: %v", err)
	}

	checker := NewHealthChecker(&HealthConfig{
		HealthCheckEndpoint: "tcp",
		ServicePort:         port,
		InstanceItemName:    "kafka",
		InstanceID:          "namespace-123",
		ControlTowerURL:     "http://localhost:3002",
		CheckTimeout:        5 * time.Second,
		Origin:              "127.0.0.1",
	}, nil)
	if checker == nil {
		t.Fatal("NewHealthChecker returned nil")
	}

	ready, statusCode, err := checker.checkHealth()
	if err != nil {
		t.Errorf("checkHealth(tcp) error = %v", err)
	}
	if !ready {
		t.Error("checkHealth(tcp) expected ready=true for listening port")
	}
	if statusCode != 0 {
		t.Errorf("checkHealth(tcp) expected statusCode=0, got %d", statusCode)
	}
}

func TestHealthChecker_checkHealth_TCP_Refused(t *testing.T) {
	// Use a port that nothing is listening on
	checker := NewHealthChecker(&HealthConfig{
		HealthCheckEndpoint: "tcp",
		ServicePort:         "19999",
		InstanceItemName:    "kafka",
		InstanceID:          "namespace-123",
		ControlTowerURL:     "http://localhost:3002",
		CheckTimeout:        2 * time.Second,
		Origin:              "127.0.0.1",
	}, nil)
	if checker == nil {
		t.Fatal("NewHealthChecker returned nil")
	}

	ready, _, err := checker.checkHealth()
	if ready {
		t.Error("checkHealth(tcp) expected ready=false for closed port")
	}
	if err == nil {
		t.Error("checkHealth(tcp) expected error for closed port")
	}
}

func TestHealthChecker_updateState(t *testing.T) {
	cfg := &HealthConfig{
		HealthCheckEndpoint: "/health",
		ServicePort:         "8080",
		InstanceItemName:    "item-123",
		InstanceID:          "namespace-123",
		ControlTowerURL:     "http://localhost:3002",
		CheckTimeout:        5 * time.Second,
	}

	checker := NewHealthChecker(cfg, nil)
	if checker == nil {
		t.Fatal("NewHealthChecker returned nil")
	}

	// Each case specifies the sequence of ready values to feed to updateState
	// and the expected final state. BOOTING→HEALTHY and UNHEALTHY→HEALTHY
	// require 2 consecutive ready checks per the state machine's stability rule.
	tests := []struct {
		name         string
		initialState HealthState
		readySeq     []bool
		wantState    HealthState
	}{
		{
			name:         "booting to healthy after 2 consecutive ready",
			initialState: StateBooting,
			readySeq:     []bool{true, true},
			wantState:    StateHealthy,
		},
		{
			name:         "booting stays booting after 1 ready check",
			initialState: StateBooting,
			readySeq:     []bool{true},
			wantState:    StateBooting,
		},
		{
			name:         "booting stays booting when not ready",
			initialState: StateBooting,
			readySeq:     []bool{false},
			wantState:    StateBooting,
		},
		{
			name:         "healthy to unhealthy",
			initialState: StateHealthy,
			readySeq:     []bool{false},
			wantState:    StateUnhealthy,
		},
		{
			name:         "healthy stays healthy when ready",
			initialState: StateHealthy,
			readySeq:     []bool{true},
			wantState:    StateHealthy,
		},
		{
			name:         "unhealthy to healthy after 2 consecutive ready",
			initialState: StateUnhealthy,
			readySeq:     []bool{true, true},
			wantState:    StateHealthy,
		},
		{
			name:         "unhealthy stays unhealthy after 1 ready check",
			initialState: StateUnhealthy,
			readySeq:     []bool{true},
			wantState:    StateUnhealthy,
		},
		{
			name:         "unhealthy stays unhealthy when not ready",
			initialState: StateUnhealthy,
			readySeq:     []bool{false},
			wantState:    StateUnhealthy,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Reset shared state so subtests don't leak consecutiveReady into each other.
			checker.state = tt.initialState
			checker.consecutiveReady = 0
			checker.lastStatus = !tt.readySeq[0]

			for _, ready := range tt.readySeq {
				checker.updateState(ready)
			}

			if checker.state != tt.wantState {
				t.Errorf("updateState() state = %v, want %v", checker.state, tt.wantState)
			}
			finalReady := tt.readySeq[len(tt.readySeq)-1]
			if checker.lastStatus != finalReady {
				t.Errorf("updateState() lastStatus = %v, want %v", checker.lastStatus, finalReady)
			}
		})
	}
}

// healthReceiver is a Control Tower or test agent that receives status updates.
func healthReceiver(t *testing.T) (string, chan HealthStatusUpdate) {
	t.Helper()
	got := make(chan HealthStatusUpdate, 10)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var u HealthStatusUpdate
		if r.URL.Path == "/health/status" && json.NewDecoder(r.Body).Decode(&u) == nil {
			got <- u
		}
	}))
	t.Cleanup(srv.Close)
	return srv.URL, got
}

func nextUpdate(t *testing.T, ch chan HealthStatusUpdate) HealthStatusUpdate {
	t.Helper()
	select {
	case u := <-ch:
		return u
	case <-time.After(5 * time.Second):
		t.Fatal("no status update")
		return HealthStatusUpdate{}
	}
}

// Control Tower and the test agent are told the service is ready only after
// two passing checks in a row, and told at once when it stops passing.
func TestHealthChecker_ReportsReadiness(t *testing.T) {
	status := http.StatusOK
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(status) }))
	defer service.Close()
	host, port, _ := splitHostPort(service.URL)
	ctURL, ct := healthReceiver(t)
	agentURL, agent := healthReceiver(t)
	checker := NewHealthChecker(&HealthConfig{
		HealthCheckEndpoint: "/health", ServicePort: port, Origin: host,
		InstanceItemName: "orders-service", InstanceItemID: "item-1", InstanceID: "inst-1",
		ControlTowerURL: ctURL, TestAgentURL: agentURL, CheckTimeout: 5 * time.Second,
	}, nil)

	for i, want := range []struct {
		status     int
		ready      bool
		statusCode int
	}{
		{http.StatusOK, false, 200},                 // first pass: not yet
		{http.StatusOK, true, 200},                  // second pass in a row
		{http.StatusServiceUnavailable, false, 503}, // stops passing
	} {
		status = want.status
		checker.performCheck()
		for name, ch := range map[string]chan HealthStatusUpdate{"control tower": ct, "test agent": agent} {
			u := nextUpdate(t, ch)
			if u.Ready != want.ready || u.Details.StatusCode != want.statusCode || u.InstanceItemID != "item-1" || u.InstanceID != "inst-1" {
				t.Errorf("check %d, %s got %+v, want ready=%v status %d", i+1, name, u, want.ready, want.statusCode)
			}
		}
	}
}

// A check that can't reach the service reports why.
func TestHealthChecker_ReportsTheError(t *testing.T) {
	ctURL, ct := healthReceiver(t)
	checker := NewHealthChecker(&HealthConfig{
		HealthCheckEndpoint: "/health", ServicePort: "1", Origin: "127.0.0.1",
		InstanceItemName: "orders-service", ControlTowerURL: ctURL, CheckTimeout: 5 * time.Second,
	}, nil)

	checker.performCheck()
	if u := nextUpdate(t, ct); u.Ready || !strings.Contains(u.Details.Error, "connection refused") {
		t.Errorf("got %+v, want not ready with the connection error", u)
	}
}

// Start checks at once, without waiting for the first interval.
func TestHealthChecker_StartChecksAtOnce(t *testing.T) {
	ctURL, ct := healthReceiver(t)
	checker := NewHealthChecker(&HealthConfig{
		HealthCheckEndpoint: "tcp", ServicePort: "1", Origin: "127.0.0.1",
		InstanceItemName: "orders-service", ControlTowerURL: ctURL, CheckTimeout: time.Second,
	}, nil)
	checker.Start()
	defer checker.Stop()

	select {
	case <-ct:
	case <-time.After(time.Second): // the first interval is 1.5 s
		t.Fatal("no status update before the first interval")
	}
}
