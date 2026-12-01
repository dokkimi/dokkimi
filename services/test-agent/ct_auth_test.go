package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestCTRequestsCarryTheInstanceToken(t *testing.T) {
	old := ctToken
	ctToken = "inst.secret"
	defer func() { ctToken = old }()

	var mu sync.Mutex
	var got []string
	ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		got = append(got, r.URL.Path+" "+r.Header.Get("Authorization"))
		mu.Unlock()
		if r.URL.Path == "/artifacts" {
			w.Write([]byte(`{"id":"a","uri":"/x"}`))
		}
	}))
	defer ct.Close()

	if err := callCTRunStage(ct.URL, "inst", 1, time.Second); err != nil {
		t.Fatal(err)
	}
	if err := NewCompletionNotifier(ct.URL+"/test-complete", nil).NotifyCompletion("inst", "success", "", nil); err != nil {
		t.Fatal(err)
	}
	NewValidationReporter(ct.URL).ReportStepResults("inst", 0, nil, true)
	NewTestExecutionLogger(ct.URL, "inst", time.Second).sendLog(TestExecutionLogMessage{InstanceID: "inst"})
	gr := &GelfReceiver{controlTowerURL: ct.URL, instanceID: "inst", httpClient: &http.Client{Timeout: time.Second}}
	gr.forwardToControlTower(ConsoleLogMessage{})
	// An unknown database fails before db-proxy, so the test agent logs it itself
	NewDatabaseQueryExecutor(ct.URL, map[string]DatabaseInfo{}, "inst").ExecuteQuery(
		context.Background(), "postgres", "missing", "SELECT 1", nil,
	)
	NewArtifactUploader(ct.URL, "inst", time.Second).Upload(
		context.Background(), ArtifactTypeScreenshot, "n", SubStepPosition{}, []byte("png"), false, nil, "",
	)

	mu.Lock()
	defer mu.Unlock()
	sort.Strings(got)
	want := []string{
		"/artifacts", "/instances/inst/run-stage", "/logs/console",
		"/logs/database", "/logs/test-execution", "/logs/test-validation", "/test-complete",
	}
	if len(got) != len(want) {
		t.Fatalf("requests: %v", got)
	}
	for i, g := range got {
		if !strings.HasPrefix(g, want[i]+" ") || !strings.HasSuffix(g, " Bearer inst.secret") {
			t.Errorf("request %d = %q, want %s with the token", i, g, want[i])
		}
	}
}
