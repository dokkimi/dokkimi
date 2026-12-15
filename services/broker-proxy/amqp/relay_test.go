package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/dokkimi/dokkimi/services/broker-proxy/shared"
)

// wire is a frame as sent on the connection: type, channel, size, payload, frame end.
func wire(f *frame) []byte {
	b := []byte{f.Type}
	b = binary.BigEndian.AppendUint16(b, f.Channel)
	b = binary.BigEndian.AppendUint32(b, uint32(len(f.Payload)))
	return append(append(b, f.Payload...), frameEnd)
}

// heartbeat is sent after the frames under test: frames are inspected in
// order, so once the peer has it, the frames before it have been logged.
var heartbeat = wire(&frame{Type: frameHeartbeat})

func publish(exchange, routingKey string) *frame {
	return methodFrame(1, methodPublish, append(append([]byte{0, 0}, shortStr(exchange)...), append(shortStr(routingKey), 0)...))
}

func deliver(exchange, routingKey string) *frame {
	args := append(shortStr("ctag-1"), make([]byte, 9)...) // delivery tag + redelivered
	return methodFrame(1, methodDeliver, append(append(args, shortStr(exchange)...), shortStr(routingKey)...))
}

// jsonHeaderFrame is a content header with a content-type property.
func jsonHeaderFrame(channel uint16, bodySize int) *frame {
	f := headerFrame(channel, bodySize)
	binary.BigEndian.PutUint16(f.Payload[12:], 0x8000)
	f.Payload = append(f.Payload, shortStr("application/json")...)
	return f
}

// startRelay connects a fake client and a fake broker through an
// amqpConnection; logs stops the logger, which sends everything queued.
func startRelay(t *testing.T) (client, server net.Conn, logs func() []shared.MessageLogMessage) {
	t.Helper()
	var mu sync.Mutex
	var got []shared.MessageLogMessage
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var m shared.MessageLogMessage
		if json.NewDecoder(r.Body).Decode(&m) == nil {
			mu.Lock()
			got = append(got, m)
			mu.Unlock()
		}
	}))
	t.Cleanup(srv.Close)
	logger := shared.NewMessageLogger(srv.URL, time.Second)
	t.Cleanup(logger.Stop)

	clientSide, proxyClient := net.Pipe()
	proxyUpstream, serverSide := net.Pipe()
	go newAmqpConnection(proxyClient, proxyUpstream, &shared.Config{}, logger).relay()
	t.Cleanup(func() { clientSide.Close(); serverSide.Close() })
	clientSide.SetDeadline(time.Now().Add(5 * time.Second))
	serverSide.SetDeadline(time.Now().Add(5 * time.Second))
	return clientSide, serverSide, func() []shared.MessageLogMessage {
		logger.Stop()
		mu.Lock()
		defer mu.Unlock()
		return append([]shared.MessageLogMessage(nil), got...)
	}
}

// sendAndReceive writes data on one end and reads it on the other.
func sendAndReceive(t *testing.T, from, to net.Conn, data []byte) []byte {
	t.Helper()
	go from.Write(data)
	got := make([]byte, len(data))
	if _, err := io.ReadFull(to, got); err != nil {
		t.Fatalf("read: %v", err)
	}
	return got
}

// A publish is forwarded byte for byte and logged with its exchange, routing
// key, content type and body, although its frames arrive in pieces and its
// body in two frames.
func TestRelay_PublishCapturedAndForwarded(t *testing.T) {
	client, server, logs := startRelay(t)

	body := `{"orderId":"ord-1","total":12.5}`
	var sent []byte
	for _, f := range []*frame{publish("shop", "order.created"), jsonHeaderFrame(1, len(body)), bodyFrame(1, body[:10]), bodyFrame(1, body[10:])} {
		sent = append(sent, wire(f)...)
	}
	go func() {
		client.Write(sent[:10]) // the method frame's header and part of its payload
		client.Write(sent[10:])
		client.Write(heartbeat)
	}()
	got := make([]byte, len(sent)+len(heartbeat))
	if _, err := io.ReadFull(server, got); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got[:len(sent)], sent) {
		t.Error("the broker didn't get the frames as sent")
	}

	l := logs()
	if len(l) != 1 {
		t.Fatalf("got %d messages, want 1: %+v", len(l), l)
	}
	b, _ := json.Marshal(l[0].Body)
	if l[0].Operation != "publish" || string(b) != body || l[0].ContentType != "application/json" ||
		l[0].Metadata["exchange"] != "shop" || l[0].Metadata["routingKey"] != "order.created" {
		t.Errorf("got %+v, want the publish with its body and routing", l[0])
	}
}

// A message from the broker is logged as a delivery; a body that isn't JSON
// is logged as text.
func TestRelay_DeliveryFromBroker(t *testing.T) {
	client, server, logs := startRelay(t)

	var sent []byte
	for _, f := range []*frame{deliver("shop", "order.created"), headerFrame(1, 11), bodyFrame(1, "hello world")} {
		sent = append(sent, wire(f)...)
	}
	sendAndReceive(t, server, client, append(sent, heartbeat...))

	l := logs()
	if len(l) != 1 || l[0].Operation != "deliver" || l[0].Body != "hello world" || l[0].Metadata["routingKey"] != "order.created" {
		t.Errorf("got %+v, want one text delivery", l)
	}
}

// A message with an empty body has no body frames: it is logged at its header.
func TestRelay_EmptyBody(t *testing.T) {
	client, server, logs := startRelay(t)

	sendAndReceive(t, client, server, append(append(wire(publish("", "jobs")), wire(headerFrame(1, 0))...), heartbeat...))

	l := logs()
	if len(l) != 1 || l[0].Body != nil || l[0].Metadata["routingKey"] != "jobs" {
		t.Errorf("got %+v, want one message with no body", l)
	}
}

// A client that disconnects before sending the whole body: the frames it
// sent are forwarded, and no partial message is logged.
func TestRelay_ClosedMidMessage(t *testing.T) {
	client, server, logs := startRelay(t)

	sent := append(append(wire(publish("shop", "order.created")), wire(headerFrame(1, 100))...), wire(bodyFrame(1, "first 40 bytes of a 100-byte message....."))...)
	sendAndReceive(t, client, server, append(sent, heartbeat...))
	client.Close()

	if l := logs(); len(l) != 0 {
		t.Errorf("got %+v, want nothing logged", l)
	}
}
