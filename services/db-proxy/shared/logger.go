package shared

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log"
	"math"
	"net/http"
	"time"
)

// DatabaseLogMessage represents the format expected by LPS POST /logs/database
type DatabaseLogMessage struct {
	LogID          string                   `json:"logId,omitempty"`
	InstanceID     string                   `json:"instanceId"`
	InstanceItemID string                   `json:"instanceItemId,omitempty"`
	DatabaseType   string                   `json:"databaseType"`
	DatabaseName   string                   `json:"databaseName"`
	Query          string                   `json:"query"`
	Params         map[string]interface{}   `json:"params,omitempty"`
	Success        bool                     `json:"success"`
	Data           []map[string]interface{} `json:"data,omitempty"`
	RowsAffected   int64                    `json:"rowsAffected"` // rows changed by a write, or returned by a read
	Error          string                   `json:"error,omitempty"`
	Duration       *int                     `json:"duration,omitempty"`
	Timestamp      string                   `json:"timestamp,omitempty"`
}

// QueryLogger handles async logging of database queries to LPS
type QueryLogger struct {
	logEndpointURL  string
	testAgentURL    string
	httpClient      *http.Client
	testAgentClient *http.Client
	logChan         chan DatabaseLogMessage
	stopChan        chan struct{}
}

// NewQueryLogger creates a new async database query logger
func NewQueryLogger(logEndpointURL string, timeout time.Duration) *QueryLogger {
	logger := &QueryLogger{
		logEndpointURL:  logEndpointURL,
		httpClient:      &http.Client{Timeout: timeout},
		testAgentClient: &http.Client{Timeout: timeout},
		logChan:         make(chan DatabaseLogMessage, 1000),
		stopChan:        make(chan struct{}),
	}

	go logger.worker()

	return logger
}

// SetTestAgentURL enables dual-write to the test-agent for inline validation.
func (l *QueryLogger) SetTestAgentURL(url string) {
	l.testAgentURL = url
}

// Log queues a database log message for async delivery to LPS
func (l *QueryLogger) Log(message DatabaseLogMessage) {
	message.LogID = newLogID()
	for i, row := range message.Data {
		message.Data[i] = JSONSafe(row).(map[string]interface{})
	}
	if message.Params != nil {
		message.Params = JSONSafe(message.Params).(map[string]interface{})
	}

	// Send the assertion-path copy immediately, decoupled from the LPS worker:
	// a slow LPS upload ahead in the queue must never delay the log the
	// test-agent is waiting on to validate the current step.
	if l.testAgentURL != "" {
		go func(msg DatabaseLogMessage) {
			if body, err := json.Marshal(msg); err == nil {
				l.sendToTestAgent(body)
			}
		}(message)
	}

	select {
	case l.logChan <- message:
		// Successfully queued
	default:
		log.Printf("[QueryLogger] WARNING: Log channel full, dropping log for query: %.80s", message.Query)
	}
}

// worker processes the log queue in background
func (l *QueryLogger) worker() {
	for {
		select {
		case message := <-l.logChan:
			l.sendLog(message)
		case <-l.stopChan:
			return
		}
	}
}

// sendLog sends a database log message to LPS
func (l *QueryLogger) sendLog(message DatabaseLogMessage) {
	body, err := json.Marshal(message)
	if err != nil {
		log.Printf("[QueryLogger] Failed to marshal log message: %v", err)
		return
	}

	// Retry transient failures — this write is the durable record. Runs on the
	// sequential worker, so retries block the queue; the buffered channel
	// absorbs the stall. The test-agent copy is sent at capture time, so this
	// blocking can never delay assertion validation. A 4xx is deterministic
	// (validation) — never retried.
	url := l.logEndpointURL + "/logs/database"
	for attempt, backoff := 0, 250*time.Millisecond; attempt < 3; attempt, backoff = attempt+1, backoff*4 {
		if attempt > 0 {
			time.Sleep(backoff)
		}
		req, err := http.NewRequest(http.MethodPost, url, bytes.NewBuffer(body))
		if err != nil {
			log.Printf("[QueryLogger] Failed to create request to %s: %v", url, err)
			return
		}
		req.Header.Set("Content-Type", "application/json")
		setCTAuth(req)

		resp, err := l.httpClient.Do(req)
		if err != nil {
			log.Printf("[QueryLogger] Failed to send log to %s (attempt %d/3): %v", url, attempt+1, err)
			continue
		}
		status := resp.StatusCode
		resp.Body.Close()
		if status >= 200 && status < 300 {
			return
		}
		if status >= 500 || status == http.StatusTooManyRequests {
			log.Printf("[QueryLogger] LPS returned status %d for query: %.80s (attempt %d/3)", status, message.Query, attempt+1)
			continue
		}
		log.Printf("[QueryLogger] LPS rejected log with status %d for query: %.80s — not retrying", status, message.Query)
		return
	}
}

// sendToTestAgent sends a copy of the log to the test-agent for inline validation.
// Retries because these logs feed in-flight assertion validation — a dropped
// POST loses the log for the current test window, unlike the LPS path where
// the log is also persisted.
func (l *QueryLogger) sendToTestAgent(body []byte) {
	url := l.testAgentURL + "/logs/database"
	for attempt, backoff := 0, 250*time.Millisecond; attempt < 3; attempt, backoff = attempt+1, backoff*4 {
		if attempt > 0 {
			time.Sleep(backoff)
		}
		req, err := http.NewRequest(http.MethodPost, url, bytes.NewBuffer(body))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")

		resp, err := l.testAgentClient.Do(req)
		if err != nil {
			log.Printf("[QueryLogger] Failed to send log to test-agent (attempt %d/3): %v", attempt+1, err)
			continue
		}
		status := resp.StatusCode
		resp.Body.Close()
		if status >= 200 && status < 300 {
			return
		}
		if status >= 500 || status == http.StatusTooManyRequests {
			log.Printf("[QueryLogger] Test-agent returned status %d (attempt %d/3)", status, attempt+1)
			continue
		}
		log.Printf("[QueryLogger] Test-agent rejected log with status %d — not retrying", status)
		return
	}
}

// JSONSafe returns v with every NaN and Infinity, which JSON can't hold,
// replaced by its text ("NaN", "Infinity", "-Infinity"), looking inside maps
// and slices. Without it the whole log can't be encoded and is lost.
func JSONSafe(v interface{}) interface{} {
	switch val := v.(type) {
	case float64:
		switch {
		case math.IsNaN(val):
			return "NaN"
		case math.IsInf(val, 1):
			return "Infinity"
		case math.IsInf(val, -1):
			return "-Infinity"
		}
	case float32:
		return JSONSafe(float64(val))
	case map[string]interface{}:
		for k, item := range val {
			val[k] = JSONSafe(item)
		}
	case []interface{}:
		for i, item := range val {
			val[i] = JSONSafe(item)
		}
	case []map[string]interface{}:
		for i, item := range val {
			val[i] = JSONSafe(item).(map[string]interface{})
		}
	}
	return v
}

// newLogID returns a random 128-bit hex id. The test-agent uses it to
// deduplicate retried log deliveries; empty (on entropy failure) just means
// no dedup for that message.
func newLogID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return ""
	}
	return hex.EncodeToString(b)
}

// Stop stops the logger worker and drains remaining logs
func (l *QueryLogger) Stop() {
	select {
	case <-l.stopChan:
		// Already closed
	default:
		close(l.stopChan)
	}

	// Drain remaining logs with timeout
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	for {
		select {
		case message := <-l.logChan:
			l.sendLog(message)
		case <-ctx.Done():
			return
		default:
			return
		}
	}
}
