package main

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"strings"
	"testing"
	"time"

	shared "github.com/dokkimi/dokkimi/services/db-proxy/shared"
	"go.mongodb.org/mongo-driver/v2/bson"
)

// opMsgWire is an OP_MSG with doc as its body
func opMsgWire(t *testing.T, requestID, responseTo int32, doc bson.D) []byte {
	t.Helper()
	raw, err := bson.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	return buildOPMsg(requestID, responseTo, 0, raw)
}

// startRelay connects a fake client and a fake server through a proxyConnection.
func startRelay(t *testing.T, logger *shared.QueryLogger) (client, server net.Conn) {
	t.Helper()
	clientSide, proxyClient := net.Pipe()
	proxyUpstream, serverSide := net.Pipe()
	pc := newProxyConnection(proxyClient, proxyUpstream, &shared.Config{}, logger, newCursorRegistry())
	go pc.relay()
	t.Cleanup(func() { clientSide.Close(); serverSide.Close() })
	go io.Copy(io.Discard, clientSide) // the client reads whatever it is sent
	return clientSide, serverSide
}

// send writes client messages and waits for the server to receive each.
func send(t *testing.T, client, server net.Conn, msgs ...[]byte) {
	t.Helper()
	for _, m := range msgs {
		go client.Write(m)
		server.SetReadDeadline(time.Now().Add(2 * time.Second))
		if _, err := readMessage(server); err != nil {
			t.Fatalf("server didn't receive the request: %v", err)
		}
	}
}

func findReply(t *testing.T, requestID, responseTo int32, names ...string) []byte {
	batch := bson.A{}
	for _, n := range names {
		batch = append(batch, bson.D{{Key: "name", Value: n}})
	}
	return opMsgWire(t, requestID, responseTo, bson.D{
		{Key: "cursor", Value: bson.D{{Key: "firstBatch", Value: batch}, {Key: "id", Value: int64(0)}, {Key: "ns", Value: "shop.x"}}},
		{Key: "ok", Value: float64(1)},
	})
}

func byCollection(t *testing.T, logs []shared.DatabaseLogMessage) map[string]shared.DatabaseLogMessage {
	t.Helper()
	m := map[string]shared.DatabaseLogMessage{}
	for _, l := range logs {
		var q struct{ Collection string }
		json.Unmarshal([]byte(l.Query), &q)
		m[q.Collection] = l
	}
	return m
}

// Replies are matched to requests by ID, not by order: a driver can have
// several requests in flight on one connection.
func TestRelay_RepliesPairedByRequestID(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	send(t, client, server,
		opMsgWire(t, 11, 0, bson.D{{Key: "find", Value: "users"}, {Key: "$db", Value: "shop"}}),
		opMsgWire(t, 12, 0, bson.D{{Key: "find", Value: "orders"}, {Key: "$db", Value: "shop"}}))
	server.Write(findReply(t, 101, 12, "order-1", "order-2"))
	server.Write(findReply(t, 102, 11, "ada"))

	got := byCollection(t, logs())
	if n := names(got["users"]); len(n) != 1 || n[0] != "ada" {
		t.Errorf("users find logged with %v, want [ada]", n)
	}
	if n := names(got["orders"]); len(n) != 2 || got["orders"].RowsAffected != 2 {
		t.Errorf("orders find logged with %v, want both orders", n)
	}
}

// A command the server rejects (ok: 0) is logged as failed with its message.
func TestRelay_CommandErrorIsFailed(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	send(t, client, server, opMsgWire(t, 5, 0, bson.D{
		{Key: "find", Value: "users"}, {Key: "filter", Value: bson.D{{Key: "age", Value: bson.D{{Key: "$foo", Value: 1}}}}}, {Key: "$db", Value: "shop"},
	}))
	server.Write(opMsgWire(t, 6, 5, bson.D{
		{Key: "ok", Value: float64(0)}, {Key: "errmsg", Value: "unknown operator: $foo"}, {Key: "code", Value: int32(2)}, {Key: "codeName", Value: "BadValue"},
	}))

	got := logs()
	if len(got) != 1 || got[0].Success || got[0].Error != "unknown operator: $foo" {
		t.Errorf("got %+v, want one failed entry with the server's message", got)
	}
}

// Drivers send insertMany's documents in a document sequence (kind 1
// section), not in the command body. They are part of the logged query.
func TestRelay_InsertManyFromDocumentSequence(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	body, _ := bson.Marshal(bson.D{{Key: "insert", Value: "users"}, {Key: "ordered", Value: true}, {Key: "$db", Value: "shop"}})
	seq := append([]byte("documents"), 0)
	for _, n := range []string{"ada", "grace"} {
		d, _ := bson.Marshal(bson.D{{Key: "name", Value: n}})
		seq = append(seq, d...)
	}
	section := append([]byte{1}, binary.LittleEndian.AppendUint32(nil, uint32(4+len(seq)))...)
	msg := append(buildOPMsg(7, 0, 0, body), append(section, seq...)...)
	binary.LittleEndian.PutUint32(msg[0:4], uint32(len(msg)))

	send(t, client, server, msg)
	server.Write(opMsgWire(t, 8, 7, bson.D{{Key: "n", Value: int32(2)}, {Key: "ok", Value: float64(1)}}))

	got := logs()
	want := `{"operation":"insertMany","collection":"users","documents":[{"name":"ada"},{"name":"grace"}]}`
	if len(got) != 1 || got[0].Query != want || !got[0].Success || got[0].RowsAffected != 2 {
		t.Errorf("got %+v, want query %s with rowsAffected 2", got, want)
	}
}

// The driver's own handshake and heartbeat commands are not logged.
func TestRelay_DriverCommandsNotLogged(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	send(t, client, server, opMsgWire(t, 1, 0, bson.D{{Key: "hello", Value: 1}, {Key: "$db", Value: "admin"}}))
	server.Write(opMsgWire(t, 2, 1, bson.D{{Key: "isWritablePrimary", Value: true}, {Key: "ok", Value: float64(1)}}))
	send(t, client, server, opMsgWire(t, 3, 0, bson.D{{Key: "ping", Value: 1}, {Key: "$db", Value: "admin"}}))
	server.Write(opMsgWire(t, 4, 3, bson.D{{Key: "ok", Value: float64(1)}}))
	send(t, client, server, opMsgWire(t, 5, 0, bson.D{{Key: "find", Value: "users"}, {Key: "$db", Value: "shop"}}))
	server.Write(findReply(t, 6, 5, "ada"))

	got := logs()
	if len(got) != 1 || !strings.Contains(got[0].Query, `"find"`) {
		t.Errorf("got %+v, want only the find", got)
	}
}

// A client that disconnects in the middle of a message: the server's
// connection is closed too, and nothing is logged.
func TestRelay_ClientGoneMidMessage(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	msg := opMsgWire(t, 9, 0, bson.D{{Key: "find", Value: "users"}, {Key: "$db", Value: "shop"}})
	client.Write(msg[:20])
	client.Close()

	server.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := server.Read(make([]byte, 1)); err != io.EOF {
		t.Errorf("server read got %v, want EOF", err)
	}
	if got := logs(); len(got) != 0 {
		t.Errorf("got %+v, want nothing logged", got)
	}
}
