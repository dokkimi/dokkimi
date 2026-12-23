package main

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"time"
)

// ctPostAttempts and ctPostFirstBackoff match the sidecars' loggers: 3
// attempts, waiting 250 ms then 1 s between them.
const ctPostAttempts = 3

var ctPostFirstBackoff = 250 * time.Millisecond

// postToControlTower POSTs a log record to Control Tower, retrying what may
// succeed later: a transport error, a 5xx, or a 429 (Control Tower's log
// store has too much waiting to be written). Any other status is a rejection
// of the record and isn't retried. Returns nil once Control Tower took it.
func postToControlTower(client *http.Client, url string, body []byte) error {
	var last error
	for attempt, backoff := 0, ctPostFirstBackoff; attempt < ctPostAttempts; attempt, backoff = attempt+1, backoff*4 {
		if attempt > 0 {
			time.Sleep(backoff)
		}
		req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(body))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json")
		setCTAuth(req)

		resp, err := client.Do(req)
		if err != nil {
			last = err
			continue
		}
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
		status := resp.StatusCode
		if status >= 200 && status < 300 {
			return nil
		}
		last = fmt.Errorf("status %d", status)
		if status < 500 && status != http.StatusTooManyRequests {
			return fmt.Errorf("rejected with status %d", status)
		}
	}
	return fmt.Errorf("gave up after %d attempts: %w", ctPostAttempts, last)
}
