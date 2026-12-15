package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/dokkimi/dokkimi/services/broker-proxy/shared"
)

// Before, Serve returned the closed listener's error on shutdown, and main
// exited on it before the logger sent what it still had queued
func TestServeReturnsNilOnShutdown(t *testing.T) {
	p := NewProxy(&shared.Config{ProxyPort: "0", BrokerPort: "1"}, nil)
	if err := p.Listen(); err != nil {
		t.Fatalf("Listen: %v", err)
	}
	served := make(chan error, 1)
	go func() { served <- p.Serve() }()

	p.Shutdown(context.Background())

	select {
	case err := <-served:
		if err != nil {
			t.Errorf("Serve() = %v, want nil", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Serve did not return after Shutdown")
	}
}

// Over TCP, as deployed: a client that produces and disconnects at once still
// has its records logged, and the broker sees the request and the close.
func TestProxy_ProduceThenDisconnect(t *testing.T) {
	logged := make(chan shared.MessageLogMessage, 1)
	ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var m shared.MessageLogMessage
		if json.NewDecoder(r.Body).Decode(&m) == nil {
			logged <- m
		}
	}))
	defer ct.Close()
	logger := shared.NewMessageLogger(ct.URL, time.Second)
	defer logger.Stop()

	broker, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer broker.Close()
	received := make(chan []byte, 1)
	go func() {
		conn, err := broker.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		all, _ := io.ReadAll(conn) // until the client's close reaches it
		received <- all
	}()

	_, brokerPort, _ := net.SplitHostPort(broker.Addr().String())
	p := NewProxy(&shared.Config{ProxyPort: "0", BrokerPort: brokerPort}, logger)
	if err := p.Listen(); err != nil {
		t.Fatal(err)
	}
	go p.Serve()
	defer p.Shutdown(context.Background())

	client, err := net.Dial("tcp", p.listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	req := request(produce(t, 9, "orders", 0, []kv{{"order-1", `{"orderId":"ord-1"}`}}), 1)
	client.Write(req)
	client.Close()

	select {
	case got := <-received:
		if !bytes.Equal(got, req) {
			t.Errorf("the broker got %d bytes, want the %d-byte request", len(got), len(req))
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the broker's connection wasn't closed")
	}
	select {
	case m := <-logged:
		if m.Operation != "produce" || m.Metadata["topic"] != "orders" || m.Metadata["key"] != "order-1" {
			t.Errorf("logged %+v", m)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the produce wasn't logged")
	}
}
