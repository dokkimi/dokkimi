package main

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

// A Control Tower that answers the given statuses in turn (the last repeats)
func fakeCT(t *testing.T, statuses ...int) (*httptest.Server, *int32) {
	t.Helper()
	var calls int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := int(atomic.AddInt32(&calls, 1)) - 1
		if n >= len(statuses) {
			n = len(statuses) - 1
		}
		w.WriteHeader(statuses[n])
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

func withFastBackoff(t *testing.T) {
	t.Helper()
	old := ctPostFirstBackoff
	ctPostFirstBackoff = time.Millisecond
	t.Cleanup(func() { ctPostFirstBackoff = old })
}

func TestPostToControlTowerRetriesBusyAndServerErrors(t *testing.T) {
	withFastBackoff(t)
	for _, first := range []int{http.StatusTooManyRequests, http.StatusServiceUnavailable, http.StatusInternalServerError} {
		srv, calls := fakeCT(t, first, http.StatusCreated)
		if err := postToControlTower(srv.Client(), srv.URL, []byte(`{}`)); err != nil {
			t.Fatalf("status %d then 201: got %v", first, err)
		}
		if *calls != 2 {
			t.Fatalf("status %d: %d calls, want 2", first, *calls)
		}
	}
}

func TestPostToControlTowerGivesUpAfterThreeAttempts(t *testing.T) {
	withFastBackoff(t)
	srv, calls := fakeCT(t, http.StatusTooManyRequests)
	if err := postToControlTower(srv.Client(), srv.URL, []byte(`{}`)); err == nil {
		t.Fatal("want an error after three 429s")
	}
	if *calls != 3 {
		t.Fatalf("%d calls, want 3", *calls)
	}
}

func TestPostToControlTowerDoesNotRetryARejection(t *testing.T) {
	withFastBackoff(t)
	srv, calls := fakeCT(t, http.StatusBadRequest)
	if err := postToControlTower(srv.Client(), srv.URL, []byte(`{}`)); err == nil {
		t.Fatal("want an error for a 400")
	}
	if *calls != 1 {
		t.Fatalf("%d calls, want 1", *calls)
	}
}

func TestPostToControlTowerRetriesATransportError(t *testing.T) {
	withFastBackoff(t)
	srv, _ := fakeCT(t, http.StatusCreated)
	url := srv.URL
	srv.Close()
	if err := postToControlTower(http.DefaultClient, url, []byte(`{}`)); err == nil {
		t.Fatal("want an error when Control Tower is unreachable")
	}
}

func TestPostToControlTowerSendsTheBodyAndToken(t *testing.T) {
	old := ctToken
	ctToken = "tok"
	t.Cleanup(func() { ctToken = old })
	var gotAuth, gotBody, gotType string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotType = r.Header.Get("Content-Type")
		b := make([]byte, 64)
		n, _ := r.Body.Read(b)
		gotBody = string(b[:n])
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	if err := postToControlTower(srv.Client(), srv.URL, []byte(`{"a":1}`)); err != nil {
		t.Fatal(err)
	}
	if gotAuth != "Bearer tok" || gotBody != `{"a":1}` || gotType != "application/json" {
		t.Fatalf("auth %q body %q type %q", gotAuth, gotBody, gotType)
	}
}
