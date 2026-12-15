package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/dokkimi/dokkimi/services/broker-proxy/shared"
	"github.com/twmb/franz-go/pkg/kmsg"
)

// startRelay connects a fake client and a fake broker through a
// kafkaConnection; logs stops the logger, which sends everything queued.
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
	go newKafkaConnection(proxyClient, proxyUpstream, &shared.Config{}, logger).relay()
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

func request(r kmsg.Request, correlationID int32) []byte {
	return kmsg.NewRequestFormatter(kmsg.FormatterClientID("orders-service")).AppendRequest(nil, r, correlationID)
}

// response frames a response body: length, correlation ID, and the empty
// tagged fields a flexible response header has.
func response(r kmsg.Response, correlationID int32) []byte {
	payload := binary.BigEndian.AppendUint32(nil, uint32(correlationID))
	if r.IsFlexible() {
		payload = append(payload, 0)
	}
	payload = r.AppendTo(payload)
	return append(binary.BigEndian.AppendUint32(nil, uint32(len(payload))), payload...)
}

// apiVersions is sent after the frames under test: frames are inspected in
// order, so once the peer has it, the frames before it have been logged.
func apiVersions() []byte { return request(kmsg.NewPtrApiVersionsRequest(), 9999) }

func produce(t *testing.T, version int16, topic string, partition int32, recs []kv) kmsg.Request {
	req := kmsg.NewPtrProduceRequest()
	req.Version = version
	req.Acks = -1
	req.TimeoutMillis = 1000
	rt := kmsg.NewProduceRequestTopic()
	rt.Topic = topic
	rp := kmsg.NewProduceRequestTopicPartition()
	rp.Partition = partition
	rp.Records = batch(t, 0, 0, -1, 0, recs)
	rt.Partitions = append(rt.Partitions, rp)
	req.Topics = append(req.Topics, rt)
	return req
}

func fetchResponse(t *testing.T, version int16, topic string, firstOffset int64, recs []kv) kmsg.Response {
	resp := kmsg.NewPtrFetchResponse()
	resp.Version = version
	rt := kmsg.NewFetchResponseTopic()
	rt.Topic = topic
	rp := kmsg.NewFetchResponseTopicPartition()
	rp.RecordBatches = batch(t, firstOffset, 0, -1, 0, recs)
	rt.Partitions = append(rt.Partitions, rp)
	resp.Topics = append(resp.Topics, rt)
	return resp
}

// readN reads n messages and returns their bytes.
func readN(t *testing.T, conn net.Conn, n int) []byte {
	t.Helper()
	var out []byte
	for i := 0; i < n; i++ {
		raw, _, err := readMessage(conn)
		if err != nil {
			t.Fatalf("read %d: %v", i, err)
		}
		out = append(out, raw...)
	}
	return out
}

// A produce is forwarded byte for byte, even when it arrives in pieces, and
// each record is logged with its topic, partition, key and body, in the
// plain (v3) and flexible (v9) encodings.
func TestRelay_ProduceCaptured(t *testing.T) {
	for _, version := range []int16{3, 9} {
		t.Run(fmt.Sprintf("v%d", version), func(t *testing.T) {
			client, server, logs := startRelay(t)

			req := request(produce(t, version, "orders", 2, []kv{
				{"order-1", `{"orderId":"ord-1","total":12.5}`},
				{"1234567890123456789", "plain text"},
			}), 7)
			go func() {
				client.Write(req[:20])
				client.Write(req[20:])
				client.Write(apiVersions())
			}()
			if got := readN(t, server, 2); !bytes.Equal(got[:len(req)], req) {
				t.Error("the broker didn't get the request as sent")
			}

			l := logs()
			if len(l) != 2 {
				t.Fatalf("got %d messages, want 2: %+v", len(l), l)
			}
			b, _ := json.Marshal(l[0].Body)
			if l[0].Operation != "produce" || string(b) != `{"orderId":"ord-1","total":12.5}` || l[0].ContentType != "application/json" ||
				l[0].Metadata["topic"] != "orders" || l[0].Metadata["partition"] != float64(2) || l[0].Metadata["key"] != "order-1" {
				t.Errorf("first record logged as %+v", l[0])
			}
			// A numeric key stays the exact text it was
			if l[1].Body != "plain text" || l[1].ContentType != "text/plain" || l[1].Metadata["key"] != "1234567890123456789" {
				t.Errorf("second record logged as %+v", l[1])
			}
		})
	}
}

// Fetched records are logged as consumed, with their offsets. Responses are
// matched to requests by correlation ID: the reply to a produce is not read
// as a fetch.
func TestRelay_FetchCaptured(t *testing.T) {
	for _, version := range []int16{4, 12} {
		t.Run(fmt.Sprintf("v%d", version), func(t *testing.T) {
			client, server, logs := startRelay(t)

			fetch := kmsg.NewPtrFetchRequest()
			fetch.Version = version
			go client.Write(append(request(fetch, 41), request(produce(t, 3, "orders", 0, []kv{{"", "x"}}), 42)...))
			readN(t, server, 2)

			produceResp := kmsg.NewPtrProduceResponse()
			produceResp.Version = 3
			replies := append(response(produceResp, 42), response(fetchResponse(t, version, "orders", 100, []kv{{"k1", `{"n":1}`}, {"k2", `{"n":2}`}}), 41)...)
			go server.Write(append(replies, response(fetchResponse(t, version, "ignored", 0, []kv{{"", "unrequested"}}), 9999)...))
			readN(t, client, 3)

			var consumed []string
			for _, m := range logs() {
				if m.Operation == "consume" {
					consumed = append(consumed, fmt.Sprintf("%v@%v:%v", m.Metadata["topic"], m.Metadata["offset"], m.Metadata["key"]))
				}
			}
			if len(consumed) != 2 || consumed[0] != "orders@100:k1" || consumed[1] != "orders@101:k2" {
				t.Errorf("consumed %v, want orders@100:k1 and orders@101:k2", consumed)
			}
		})
	}
}

// A produce the proxy can't parse is still forwarded and not logged; the
// connection goes on, and the next produce is logged.
func TestRelay_MalformedProduceForwarded(t *testing.T) {
	client, server, logs := startRelay(t)

	good := request(produce(t, 3, "orders", 0, []kv{{"", "after"}}), 2)
	bad := append([]byte(nil), good...)
	bad = bad[:len(bad)-30]                             // cut into the record batch
	binary.BigEndian.PutUint32(bad, uint32(len(bad)-4)) // with a consistent frame length
	binary.BigEndian.PutUint32(bad[8:], 1)              // correlation ID 1
	go client.Write(append(append(bad, good...), apiVersions()...))
	if got := readN(t, server, 3); !bytes.Equal(got[:len(bad)], bad) {
		t.Error("the malformed request wasn't forwarded as sent")
	}

	l := logs()
	if len(l) != 1 || l[0].Body != "after" {
		t.Errorf("got %+v, want only the valid produce", l)
	}
}

// One partition's batch that can't be read doesn't lose the records of the
// others in the same produce.
func TestRelay_UnreadableBatchKeepsOtherPartitions(t *testing.T) {
	client, server, logs := startRelay(t)

	req := produce(t, 9, "orders", 0, []kv{{"", "readable"}}).(*kmsg.ProduceRequest)
	bad := kmsg.NewProduceRequestTopicPartition()
	bad.Partition = 1
	bad.Records = batch(t, 0, 0, -1, 0, []kv{{"", "unreadable"}})
	bad.Records[22] |= 0x07 // attributes (bytes 21-22): compression codec 7 doesn't exist
	req.Topics[0].Partitions = append(req.Topics[0].Partitions, bad)
	go client.Write(append(request(req, 1), apiVersions()...))
	readN(t, server, 2)

	l := logs()
	if len(l) != 1 || l[0].Body != "readable" {
		t.Errorf("got %+v, want the readable partition's record", l)
	}
}

// A message cut short is an error, not a message.
func TestReadMessage_CutShort(t *testing.T) {
	short := append(binary.BigEndian.AppendUint32(nil, 10), 1, 2, 3)
	if _, _, err := readMessage(bytes.NewReader(short)); err == nil {
		t.Error("a message cut short was accepted")
	}
}
