package main

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Graylog2/go-gelf/gelf"
)

func TestGelfReceiver_HandleBuildsTheConsoleLog(t *testing.T) {
	tests := []struct {
		name string
		msg  gelf.Message
		want ConsoleLogMessage
	}{
		{"tag names the service, _source the stream",
			gelf.Message{Short: "ERROR: payment declined", Level: 6, TimeUnix: 1.5,
				Extra: map[string]interface{}{"_tag": "orders-api", "_container_name": "c1", "_source": "stderr"}},
			ConsoleLogMessage{Service: "orders-api", Source: "stderr", Message: "ERROR: payment declined", Timestamp: 1.5, Level: "ERROR"}},
		{"container name when there is no tag",
			gelf.Message{Short: "[warn] slow query", Level: 6, Extra: map[string]interface{}{"_container_name": "c1"}},
			ConsoleLogMessage{Service: "c1", Source: "stdout", Message: "[warn] slow query", Level: "WARN"}},
		{"syslog error level means stderr",
			gelf.Message{Short: "listening", Level: 3, Extra: map[string]interface{}{"_tag": "orders-api"}},
			ConsoleLogMessage{Service: "orders-api", Source: "stderr", Message: "listening", Level: "INFO"}},
		{"a non-string tag is ignored",
			gelf.Message{Short: "debug: cache miss", Level: 7, Extra: map[string]interface{}{"_tag": 42}},
			ConsoleLogMessage{Source: "stdout", Message: "debug: cache miss", Level: "DEBUG"}},
		{"empty line", gelf.Message{Level: 6}, ConsoleLogMessage{Source: "stdout", Level: "INFO"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gr := &GelfReceiver{logBuffer: NewStepLogBuffer(), forwardCh: make(chan ConsoleLogMessage, 1)}
			gr.handle(&tt.msg)

			_, _, _, logs := gr.logBuffer.Snapshot()
			if len(logs) != 1 || logs[0] != tt.want {
				t.Errorf("buffered %+v, want %+v", logs, tt.want)
			}
			if forwarded := <-gr.forwardCh; forwarded != tt.want {
				t.Errorf("forwarded %+v, want %+v", forwarded, tt.want)
			}
		})
	}
}

// With Control Tower slow, the forward queue fills: the line is still kept
// for the step's assertions, and reading the socket doesn't stall
func TestGelfReceiver_FullForwardQueueDoesNotBlock(t *testing.T) {
	gr := &GelfReceiver{logBuffer: NewStepLogBuffer(), forwardCh: make(chan ConsoleLogMessage)}
	done := make(chan struct{})
	go func() {
		gr.handle(&gelf.Message{Short: "order created", Extra: map[string]interface{}{"_tag": "orders-api"}})
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("handle blocked on a full forward queue")
	}
	if _, _, _, logs := gr.logBuffer.Snapshot(); len(logs) != 1 {
		t.Errorf("buffered %d lines, want 1", len(logs))
	}
}

// A line from a service travels UDP → step buffer → Control Tower, a bad
// datagram doesn't stop the receiver, and Close ends Run
func TestGelfReceiver_ForwardsOverUDPToControlTower(t *testing.T) {
	forwarded := make(chan map[string]interface{}, 4)
	ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]interface{}
		json.NewDecoder(r.Body).Decode(&body)
		forwarded <- body
	}))
	defer ct.Close()

	reader, err := newGelfReader("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	gr := &GelfReceiver{
		reader:          reader,
		logBuffer:       NewStepLogBuffer(),
		controlTowerURL: ct.URL,
		instanceID:      "inst",
		httpClient:      &http.Client{Timeout: 5 * time.Second},
		serviceItemIDs:  map[string]string{"svc": "item-svc"},
		forwardCh:       make(chan ConsoleLogMessage, 4),
		done:            make(chan struct{}),
	}
	go gr.forwardWorker()
	stopped := make(chan struct{})
	go func() {
		gr.Run()
		close(stopped)
	}()

	conn, err := net.Dial("udp", reader.Addr())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.Write([]byte("not gelf"))
	// As Docker's GELF driver sends a stdout line
	line, _ := json.Marshal(map[string]interface{}{
		"version": "1.1", "host": "h", "short_message": "order 17 created", "timestamp": 1.5, "level": 6, "_tag": "svc",
	})
	for _, d := range chunk(9, line, 40) {
		conn.Write(d)
	}

	select {
	case body := <-forwarded:
		want := map[string]interface{}{
			"log": "order 17 created", "stream": "stdout", "time": "1970-01-01T00:00:01.5Z",
			"instanceId": "inst", "instanceItemId": "item-svc",
		}
		for k, v := range want {
			if body[k] != v {
				t.Errorf("forwarded %s = %v, want %v", k, body[k], v)
			}
		}
	case <-time.After(5 * time.Second):
		t.Fatal("nothing forwarded to Control Tower")
	}
	if _, _, _, logs := gr.logBuffer.Snapshot(); len(logs) != 1 || logs[0].Service != "svc" {
		t.Errorf("buffered %+v, want the one line from svc", logs)
	}

	gr.Close()
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("Run didn't return after Close")
	}
}
