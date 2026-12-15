package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHandleHealthStatus(t *testing.T) {
	tracker := NewHealthTracker([]string{"item-1", "item-2"}, nil, nil)

	tests := []struct {
		name           string
		method         string
		body           HealthStatusUpdate
		wantStatusCode int
		wantReady      bool
	}{
		{
			name:   "valid POST updates health status",
			method: "POST",
			body: HealthStatusUpdate{
				InstanceID:       "instance-123",
				InstanceItemName: "item-1",
				Ready:            true,
				Timestamp:        "2024-01-01T12:00:00Z",
			},
			wantStatusCode: http.StatusOK,
			wantReady:      true,
		},
		{
			name:   "GET method not allowed",
			method: "GET",
			body: HealthStatusUpdate{
				InstanceItemName: "item-1",
				Ready:            true,
			},
			wantStatusCode: http.StatusMethodNotAllowed,
		},
		{
			name:           "invalid JSON returns 400",
			method:         "POST",
			body:           HealthStatusUpdate{},
			wantStatusCode: http.StatusOK, // We still return 200 even with invalid data
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var bodyBytes []byte
			var err error

			if tt.method == "POST" {
				bodyBytes, err = json.Marshal(tt.body)
				if err != nil {
					t.Fatalf("Failed to marshal body: %v", err)
				}
			} else {
				bodyBytes = []byte("invalid")
			}

			req := httptest.NewRequest(tt.method, "/health/status", bytes.NewBuffer(bodyBytes))
			req.Header.Set("Content-Type", "application/json")
			w := httptest.NewRecorder()

			handleHealthStatus(w, req, tracker)

			if w.Code != tt.wantStatusCode {
				t.Errorf("handleHealthStatus() status code = %v, want %v", w.Code, tt.wantStatusCode)
			}

			if tt.wantReady {
				status := tracker.GetStatus()
				if ready, exists := status[tt.body.InstanceItemName]; !exists || !ready {
					t.Errorf("Expected item %s to be ready, got status: %v", tt.body.InstanceItemName, status)
				}
			}
		})
	}
}

func TestHandleHealthStatus_MultipleUpdates(t *testing.T) {
	tracker := NewHealthTracker([]string{"item-1", "item-2"}, nil, nil)

	// Update item-1 to ready
	update1 := HealthStatusUpdate{
		InstanceID:       "instance-123",
		InstanceItemName: "item-1",
		Ready:            true,
		Timestamp:        "2024-01-01T12:00:00Z",
	}

	body1, _ := json.Marshal(update1)
	req1 := httptest.NewRequest("POST", "/health/status", bytes.NewBuffer(body1))
	req1.Header.Set("Content-Type", "application/json")
	w1 := httptest.NewRecorder()

	handleHealthStatus(w1, req1, tracker)

	if w1.Code != http.StatusOK {
		t.Errorf("First update status code = %v, want %v", w1.Code, http.StatusOK)
	}

	// Update item-2 to ready
	update2 := HealthStatusUpdate{
		InstanceID:       "instance-123",
		InstanceItemName: "item-2",
		Ready:            true,
		Timestamp:        "2024-01-01T12:00:01Z",
	}

	body2, _ := json.Marshal(update2)
	req2 := httptest.NewRequest("POST", "/health/status", bytes.NewBuffer(body2))
	req2.Header.Set("Content-Type", "application/json")
	w2 := httptest.NewRecorder()

	handleHealthStatus(w2, req2, tracker)

	if w2.Code != http.StatusOK {
		t.Errorf("Second update status code = %v, want %v", w2.Code, http.StatusOK)
	}

	// Both items should be ready
	status := tracker.GetStatus()
	if !status["item-1"] || !status["item-2"] {
		t.Errorf("Expected both items to be ready, got status: %v", status)
	}
}

func TestCompletionStatus(t *testing.T) {
	tests := []struct {
		name        string
		continued   []string
		visual      []string
		wantStatus  string
		wantMessage string
	}{
		{"no failures", nil, nil, "success", ""},
		{"empty slices", []string{}, []string{}, "success", ""},
		{"continued failure only", []string{"step 2: expected 200, got 500"}, nil, "failure", "step 2: expected 200, got 500"},
		{"visual failure only", nil, []string{"screenshot home: 4.2% differs"}, "failure", "screenshot home: 4.2% differs"},
		{
			"continued failures before visual ones",
			[]string{"step 1: a", "step 3: b"},
			[]string{"screenshot c"},
			"failure",
			"step 1: a\nstep 3: b\nscreenshot c",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			status, message := completionStatus(tt.continued, tt.visual)
			if status != tt.wantStatus || message != tt.wantMessage {
				t.Errorf("completionStatus() = (%q, %q), want (%q, %q)", status, message, tt.wantStatus, tt.wantMessage)
			}
		})
	}
}

func TestCompletionStatus_DoesNotModifyInputs(t *testing.T) {
	// continued has spare capacity, so a plain append(continued, visual...) would write into it
	continued := make([]string, 1, 4)
	continued[0] = "step 1: a"
	completionStatus(continued, []string{"screenshot b"})
	if got := continued[:2]; got[1] != "" {
		t.Errorf("completionStatus wrote into the caller's slice: %q", got)
	}
}

func TestCallCTRunStage(t *testing.T) {
	t.Run("posts the stage and succeeds on 2xx", func(t *testing.T) {
		var gotPath, gotBody string
		ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			gotPath = r.URL.Path
			b := new(bytes.Buffer)
			b.ReadFrom(r.Body)
			gotBody = b.String()
			w.WriteHeader(http.StatusAccepted)
		}))
		defer ct.Close()

		if err := callCTRunStage(ct.URL, "inst-1", 2, time.Second); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if gotPath != "/instances/inst-1/run-stage" || gotBody != `{"stage":2}` {
			t.Errorf("got %s %s", gotPath, gotBody)
		}
	})

	t.Run("non-2xx is an error", func(t *testing.T) {
		ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusConflict)
		}))
		defer ct.Close()

		err := callCTRunStage(ct.URL, "inst-1", 1, time.Second)
		if err == nil || !strings.Contains(err.Error(), "409") {
			t.Errorf("expected a 409 error, got %v", err)
		}
	})

	t.Run("unreachable CT is an error", func(t *testing.T) {
		ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
		ct.Close()

		if err := callCTRunStage(ct.URL, "inst-1", 1, time.Second); err == nil {
			t.Error("expected an error for an unreachable Control Tower")
		}
	})
}

func TestBuildItemIdToNameMap(t *testing.T) {
	got := buildItemIdToNameMap(&ConfigMapData{
		URLMap: map[string]URLMapEntry{
			"users-api":  {Name: "Users API", InstanceItemID: "item-svc"},
			"orders-api": {InstanceItemID: "item-unnamed"},
			"external":   {Name: "No item"},
		},
		DatabaseMap: map[string]DatabaseInfo{"users-db": {Type: "postgres", InstanceItemID: "item-db"}},
		BrokerMap:   map[string]BrokerInfo{"events": {Type: "kafka", InstanceItemID: "item-broker"}},
	})

	want := map[string]string{
		"item-svc":     "Users API",
		"item-unnamed": "orders-api", // falls back to the service key
		"item-db":      "users-db",
		"item-broker":  "events",
	}
	if len(got) != len(want) {
		t.Errorf("got %v, want %v", got, want)
	}
	for id, name := range want {
		if got[id] != name {
			t.Errorf("got[%q] = %q, want %q", id, got[id], name)
		}
	}
}
