package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestApiResponseToExtractDoc(t *testing.T) {
	t.Run("parses JSON body", func(t *testing.T) {
		resp := &APIResponse{
			StatusCode: 200,
			Body:       []byte(`{"name":"Alice","age":30}`),
		}
		doc := apiResponseToExtractDoc(resp)
		if doc["statusCode"] != 200 {
			t.Errorf("expected statusCode 200, got %v", doc["statusCode"])
		}
		body, ok := doc["body"].(map[string]interface{})
		if !ok {
			t.Fatalf("expected parsed body, got %T", doc["body"])
		}
		if body["name"] != "Alice" {
			t.Errorf("expected name=Alice, got %v", body["name"])
		}
	})

	t.Run("non-JSON body stored as string", func(t *testing.T) {
		resp := &APIResponse{
			StatusCode: 200,
			Body:       []byte(`not json`),
		}
		doc := apiResponseToExtractDoc(resp)
		if doc["body"] != "not json" {
			t.Errorf("expected raw string body, got %v", doc["body"])
		}
	})

	t.Run("empty body omits body key", func(t *testing.T) {
		resp := &APIResponse{StatusCode: 204, Body: nil}
		doc := apiResponseToExtractDoc(resp)
		if _, ok := doc["body"]; ok {
			t.Error("expected no body key for nil body")
		}
	})

	t.Run("headers lowercased", func(t *testing.T) {
		resp := &APIResponse{
			StatusCode: 200,
			Body:       []byte(`{}`),
			Headers: map[string][]string{
				"Content-Type": {"application/json"},
				"X-Request-ID": {"abc123"},
			},
		}
		doc := apiResponseToExtractDoc(resp)
		headers := doc["headers"].(map[string]interface{})
		if _, ok := headers["content-type"]; !ok {
			t.Error("expected lowercased content-type key")
		}
		if _, ok := headers["x-request-id"]; !ok {
			t.Error("expected lowercased x-request-id key")
		}
	})

	t.Run("nil headers omits key", func(t *testing.T) {
		resp := &APIResponse{StatusCode: 200}
		doc := apiResponseToExtractDoc(resp)
		if _, ok := doc["headers"]; ok {
			t.Error("expected no headers key when nil")
		}
	})

	t.Run("JSON array body", func(t *testing.T) {
		resp := &APIResponse{
			StatusCode: 200,
			Body:       []byte(`[1,2,3]`),
		}
		doc := apiResponseToExtractDoc(resp)
		arr, ok := doc["body"].([]interface{})
		if !ok {
			t.Fatalf("expected parsed array body, got %T", doc["body"])
		}
		if len(arr) != 3 {
			t.Errorf("expected 3 elements, got %d", len(arr))
		}
	})
}

func TestNormalizeResponseForUntil(t *testing.T) {
	t.Run("remaps statusCode to status", func(t *testing.T) {
		raw := map[string]interface{}{
			"statusCode": 200,
			"body":       map[string]interface{}{"ok": true},
		}
		norm := normalizeResponseForUntil(raw)
		if _, ok := norm["statusCode"]; ok {
			t.Error("expected statusCode to be removed")
		}
		status, ok := toFloat(norm["status"])
		if !ok || status != 200 {
			t.Errorf("expected status=200, got %v", norm["status"])
		}
	})

	t.Run("preserves existing status", func(t *testing.T) {
		raw := map[string]interface{}{
			"statusCode": 200,
			"status":     float64(201),
		}
		norm := normalizeResponseForUntil(raw)
		if norm["status"] != float64(201) {
			t.Errorf("expected existing status=201 preserved, got %v", norm["status"])
		}
	})

	t.Run("adds missing headers and body", func(t *testing.T) {
		raw := map[string]interface{}{"statusCode": 404}
		norm := normalizeResponseForUntil(raw)
		if norm["headers"] == nil {
			t.Error("expected empty headers map")
		}
		if norm["body"] == nil {
			t.Error("expected empty body map")
		}
	})

	t.Run("nil input returns safe defaults", func(t *testing.T) {
		norm := normalizeResponseForUntil(nil)
		if norm["status"] != nil {
			t.Errorf("expected nil status, got %v", norm["status"])
		}
		if norm["headers"] == nil {
			t.Error("expected empty headers map")
		}
		if norm["body"] == nil {
			t.Error("expected empty body map")
		}
	})

	t.Run("does not mutate input", func(t *testing.T) {
		raw := map[string]interface{}{"statusCode": 200}
		normalizeResponseForUntil(raw)
		if _, ok := raw["statusCode"]; !ok {
			t.Error("original map should not be mutated")
		}
	})
}

func TestStripScheme(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		{"http://example.com/path", "example.com/path"},
		{"https://example.com/path", "example.com/path"},
		{"example.com/path", "example.com/path"},
		{"http://", ""},
		{"https://", ""},
		{"", ""},
		{"ftp://example.com", "ftp://example.com"},
	}
	for _, tc := range tests {
		t.Run(tc.input, func(t *testing.T) {
			result := stripScheme(tc.input)
			if result != tc.expected {
				t.Errorf("stripScheme(%q) = %q, expected %q", tc.input, result, tc.expected)
			}
		})
	}
}

func TestBuildRequestBody(t *testing.T) {
	t.Run("string body sent as-is", func(t *testing.T) {
		body := "grant_type=client_credentials&client_id=test&scope=openid"
		reader, err := buildRequestBody(body)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		result, _ := io.ReadAll(reader)
		if string(result) != body {
			t.Errorf("expected raw string %q, got %q", body, string(result))
		}
	})

	t.Run("string body preserves ampersands", func(t *testing.T) {
		body := "a=1&b=2&c=3"
		reader, err := buildRequestBody(body)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		result, _ := io.ReadAll(reader)
		if strings.Contains(string(result), `\u0026`) {
			t.Error("ampersands should not be JSON-escaped to \\u0026")
		}
		if string(result) != body {
			t.Errorf("expected %q, got %q", body, string(result))
		}
	})

	t.Run("string body has no surrounding quotes", func(t *testing.T) {
		body := "key=value"
		reader, err := buildRequestBody(body)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		result, _ := io.ReadAll(reader)
		if strings.HasPrefix(string(result), `"`) || strings.HasSuffix(string(result), `"`) {
			t.Error("string body should not be wrapped in JSON quotes")
		}
	})

	t.Run("map body is JSON-encoded", func(t *testing.T) {
		body := map[string]interface{}{"name": "Alice", "age": float64(30)}
		reader, err := buildRequestBody(body)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		result, _ := io.ReadAll(reader)
		if !strings.Contains(string(result), `"name"`) {
			t.Error("expected JSON-encoded map body")
		}
	})

	t.Run("nil body returns empty reader", func(t *testing.T) {
		reader, err := buildRequestBody(nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		result, _ := io.ReadAll(reader)
		if string(result) != "null" {
			t.Errorf("expected null for nil body, got %q", string(result))
		}
	})
}

func TestBuildFormDataBody(t *testing.T) {
	t.Run("plain string field", func(t *testing.T) {
		formData := map[string]interface{}{
			"name": "Alice",
		}
		reader, ct, err := buildFormDataBody(formData)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !strings.HasPrefix(ct, "multipart/form-data; boundary=") {
			t.Errorf("expected multipart content type, got %q", ct)
		}
		body, _ := io.ReadAll(reader)
		if !strings.Contains(string(body), "Alice") {
			t.Error("expected body to contain field value")
		}
	})

	t.Run("file upload part", func(t *testing.T) {
		formData := map[string]interface{}{
			"file": map[string]interface{}{
				"filename":    "test.txt",
				"content":     "hello world",
				"contentType": "text/plain",
			},
		}
		reader, ct, err := buildFormDataBody(formData)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		body, _ := io.ReadAll(reader)
		bodyStr := string(body)
		if !strings.Contains(bodyStr, `filename="test.txt"`) {
			t.Error("expected filename in Content-Disposition")
		}
		if !strings.Contains(bodyStr, "hello world") {
			t.Error("expected file content in body")
		}
		if !strings.Contains(bodyStr, "Content-Type: text/plain") {
			t.Error("expected Content-Type header on file part")
		}
		_ = ct
	})

	t.Run("file upload defaults contentType to octet-stream", func(t *testing.T) {
		formData := map[string]interface{}{
			"file": map[string]interface{}{
				"filename": "data.bin",
				"content":  "binary",
			},
		}
		reader, _, err := buildFormDataBody(formData)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		body, _ := io.ReadAll(reader)
		if !strings.Contains(string(body), "Content-Type: application/octet-stream") {
			t.Error("expected default octet-stream content type")
		}
	})

	t.Run("array values sent as repeated key[] fields", func(t *testing.T) {
		formData := map[string]interface{}{
			"tags": []interface{}{"alpha", "beta"},
		}
		reader, _, err := buildFormDataBody(formData)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		body, _ := io.ReadAll(reader)
		bodyStr := string(body)
		if !strings.Contains(bodyStr, `name="tags[]"`) {
			t.Error("expected tags[] field name")
		}
		if !strings.Contains(bodyStr, "alpha") || !strings.Contains(bodyStr, "beta") {
			t.Error("expected both array values in body")
		}
	})

	t.Run("filename with quotes is escaped", func(t *testing.T) {
		formData := map[string]interface{}{
			"file": map[string]interface{}{
				"filename": `my"file.txt`,
				"content":  "data",
			},
		}
		reader, _, err := buildFormDataBody(formData)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		body, _ := io.ReadAll(reader)
		bodyStr := string(body)
		if strings.Contains(bodyStr, `filename="my"file.txt"`) {
			t.Error("unescaped quote in filename allows header injection")
		}
		if !strings.Contains(bodyStr, `filename="my\"file.txt"`) {
			t.Errorf("expected escaped quote in filename, got:\n%s", bodyStr)
		}
	})

	t.Run("array key already ending in [] is not doubled", func(t *testing.T) {
		formData := map[string]interface{}{
			"tags[]": []interface{}{"a", "b"},
		}
		reader, _, err := buildFormDataBody(formData)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		body, _ := io.ReadAll(reader)
		bodyStr := string(body)
		if strings.Contains(bodyStr, `name="tags[][]"`) {
			t.Error("double [] suffix on array key")
		}
		if !strings.Contains(bodyStr, `name="tags[]"`) {
			t.Errorf("expected tags[] field name, got:\n%s", bodyStr)
		}
	})

	t.Run("object without filename/content is JSON-serialized", func(t *testing.T) {
		formData := map[string]interface{}{
			"meta": map[string]interface{}{
				"key": "value",
			},
		}
		reader, _, err := buildFormDataBody(formData)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		body, _ := io.ReadAll(reader)
		bodyStr := string(body)
		if !strings.Contains(bodyStr, `"key":"value"`) && !strings.Contains(bodyStr, `"key": "value"`) {
			t.Error("expected JSON-serialized object in body")
		}
	})
}

func TestRootCause(t *testing.T) {
	t.Run("nil error", func(t *testing.T) {
		if rootCause(nil) != "unknown error" {
			t.Error("expected 'unknown error' for nil")
		}
	})

	t.Run("simple error", func(t *testing.T) {
		err := errors.New("something broke")
		if rootCause(err) != "something broke" {
			t.Errorf("expected 'something broke', got %q", rootCause(err))
		}
	})

	t.Run("wrapped error unwraps to root", func(t *testing.T) {
		inner := errors.New("root cause")
		mid := fmt.Errorf("mid layer: %w", inner)
		outer := fmt.Errorf("outer layer: %w", mid)
		if rootCause(outer) != "root cause" {
			t.Errorf("expected 'root cause', got %q", rootCause(outer))
		}
	})
}

func TestAppendQueryParams(t *testing.T) {
	t.Run("single string param", func(t *testing.T) {
		result, err := appendQueryParams("http://example.com/path", map[string]interface{}{
			"key": "value",
		})
		if err != nil {
			t.Fatal(err)
		}
		if result != "http://example.com/path?key=value" {
			t.Errorf("got %q", result)
		}
	})

	t.Run("array param sends repeated keys", func(t *testing.T) {
		result, err := appendQueryParams("http://example.com/docs", map[string]interface{}{
			"queries[]": []interface{}{"limit(10)", "offset(0)"},
		})
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(result, "queries%5B%5D=limit%2810%29") || !strings.Contains(result, "queries%5B%5D=offset%280%29") {
			t.Errorf("expected encoded array params, got %q", result)
		}
	})

	t.Run("preserves existing query string", func(t *testing.T) {
		result, err := appendQueryParams("http://example.com/path?existing=yes", map[string]interface{}{
			"added": "true",
		})
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(result, "existing=yes") || !strings.Contains(result, "added=true") {
			t.Errorf("expected both params, got %q", result)
		}
	})

	t.Run("numeric values converted to string", func(t *testing.T) {
		result, err := appendQueryParams("http://example.com/path", map[string]interface{}{
			"limit": 10,
		})
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(result, "limit=10") {
			t.Errorf("expected limit=10, got %q", result)
		}
	})
}

func TestSlowRequestIsSentOnce(t *testing.T) {
	var hits atomic.Int32
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		time.Sleep(300 * time.Millisecond)
	}))
	defer slow.Close()
	ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer ct.Close()

	e := NewTestExecutor(slow.URL, 50*time.Millisecond, nil, NewTestExecutionLogger(ct.URL, "inst", time.Second))
	_, err := e.executeAPIStep(context.Background(), StepAction{Type: "httpRequest", Method: "POST", URL: "svc/orders"}, 0)
	if err == nil {
		t.Fatal("expected the timeout to fail the step")
	}
	if n := hits.Load(); n != 1 {
		t.Errorf("the service got the request %d times, want 1", n)
	}
}

func TestIsDialError(t *testing.T) {
	// Nothing listens on a closed server's port: connecting fails
	closed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	closed.Close()
	_, err := http.Get(closed.URL)
	if !isDialError(err) {
		t.Errorf("connection refused should be a dial error: %v", err)
	}

	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(200 * time.Millisecond)
	}))
	defer slow.Close()
	_, err = (&http.Client{Timeout: 20 * time.Millisecond}).Get(slow.URL)
	if err == nil || isDialError(err) {
		t.Errorf("a timeout after connecting is not a dial error: %v", err)
	}
}
