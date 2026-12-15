package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The config file Control Tower writes: each value is itself JSON text.
func TestFileConfigLoader_Load(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	os.WriteFile(path, []byte(`{
		"urlMap": "{\"service-a\":{\"scheme\":\"http\",\"url\":\"http://service-a:3000\",\"name\":\"service-a\"}}",
		"httpMocks": "[{\"method\":\"GET\",\"origin\":\"*\",\"target\":\"api.stripe.com\",\"path\":\"/v1/charges\",\"responseStatus\":200}]"
	}`), 0o600)
	cache := NewMockCache(time.Minute)
	loader := NewFileConfigLoader(path, cache)

	if err := loader.Load(); err != nil {
		t.Fatal(err)
	}
	if !loader.IsInitialized() {
		t.Error("not initialized after loading")
	}
	if got := cache.GetUrlMap()["service-a"].URL; got != "http://service-a:3000" {
		t.Errorf("service-a URL = %q", got)
	}
	if m := cache.GetMocks(); len(m) != 1 || m[0].Target != "api.stripe.com" || *m[0].ResponseStatus != 200 {
		t.Errorf("mocks = %+v", m)
	}
}

// A file without mocks or a URL map leaves both empty: nothing is mocked,
// and no mock from before stays.
func TestFileConfigLoader_LoadEmpty(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	os.WriteFile(path, []byte(`{}`), 0o600)
	cache := NewMockCache(time.Minute)
	cache.SetMocks([]MockEndpoint{{Method: "GET", Path: "/old"}})

	if err := NewFileConfigLoader(path, cache).Load(); err != nil {
		t.Fatal(err)
	}
	if len(cache.GetMocks()) != 0 || len(cache.GetUrlMap()) != 0 {
		t.Errorf("got mocks %v and URL map %v, want both empty", cache.GetMocks(), cache.GetUrlMap())
	}
}

// A file that can't be read or parsed fails the load (the interceptor won't
// start) and leaves the loader uninitialized.
func TestFileConfigLoader_LoadErrors(t *testing.T) {
	dir := t.TempDir()
	for name, tc := range map[string]struct{ content, wantErr string }{
		"missing file":   {"", "failed to read config file"},
		"not JSON":       {`not json`, "failed to parse config file"},
		"mocks not JSON": {`{"httpMocks":"[{"}`, "failed to parse mocks"},
		"URL map wrong":  {`{"urlMap":"[1,2]"}`, "failed to parse URL map"},
	} {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(dir, strings.ReplaceAll(name, " ", "-"))
			if tc.content != "" {
				os.WriteFile(path, []byte(tc.content), 0o600)
			}
			loader := NewFileConfigLoader(path, NewMockCache(time.Minute))
			if err := loader.Load(); err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Errorf("got %v, want an error containing %q", err, tc.wantErr)
			}
			if loader.IsInitialized() {
				t.Error("initialized after a failed load")
			}
		})
	}
}
