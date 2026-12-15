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
)

// wire is a packet as sent on the connection: length, sequence ID, payload.
func wire(payload []byte) []byte { return (&mysqlPacket{payload: payload}).rawBytes() }

func eofPacket(status uint16) []byte {
	return wire([]byte{eofHeader, 0, 0, byte(status), byte(status >> 8)})
}

func errPacket(code uint16, state, msg string) []byte {
	return wire(append([]byte{errHeader, byte(code), byte(code >> 8), '#'}, state+msg...))
}

// typedColumnDef is columnDefPacket with another field type; the type is the
// 6th byte from the end (type, flags(2), decimals, filler(2)).
func typedColumnDef(name string, ft byte) []byte {
	p := columnDefPacket(name)
	p[len(p)-6] = ft
	return wire(p)
}

// startRelay connects a fake client and a fake server through a proxyConnection.
func startRelay(t *testing.T, logger *shared.QueryLogger) (client, server net.Conn) {
	t.Helper()
	clientSide, proxyClient := net.Pipe()
	proxyUpstream, serverSide := net.Pipe()
	pc := newProxyConnection(proxyClient, proxyUpstream, &shared.Config{}, logger)
	go pc.relay()
	t.Cleanup(func() { clientSide.Close(); serverSide.Close() })
	go io.Copy(io.Discard, clientSide) // the client reads whatever it is sent
	return clientSide, serverSide
}

// exchange sends a client packet, waits for the server to receive it, then
// sends the server's replies.
func exchange(t *testing.T, client, server net.Conn, request []byte, replies ...[]byte) {
	t.Helper()
	go client.Write(request)
	server.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := readPacket(server); err != nil {
		t.Fatalf("server didn't receive the request: %v", err)
	}
	for _, r := range replies {
		if _, err := server.Write(r); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(50 * time.Millisecond)
}

func query(sql string) []byte { return wire(append([]byte{comQuery}, sql...)) }

func dataJSON(l shared.DatabaseLogMessage) string {
	b, _ := json.Marshal(l.Data)
	return string(b)
}

// A query the server rejects is logged as failed with the server's message,
// and the next query still gets its own result.
func TestRelay_ErrorIsAFailedQuery(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	exchange(t, client, server, query("SELECT * FROM missing"), errPacket(1146, "42S02", "Table 'shop.missing' doesn't exist"))
	exchange(t, client, server, query("UPDATE users SET active = 1"), wire(okPacket(2, autocommit).payload))

	got := logs()
	if len(got) != 2 {
		t.Fatalf("got %d entries, want 2: %+v", len(got), got)
	}
	if got[0].Query != "SELECT * FROM missing" || got[0].Success || got[0].Error != "Table 'shop.missing' doesn't exist" {
		t.Errorf("first entry %+v, want failed with the server's message", got[0])
	}
	if got[1].Query != "UPDATE users SET active = 1" || !got[1].Success || got[1].RowsAffected != 2 {
		t.Errorf("second entry %+v, want successful with 2 rows", got[1])
	}
}

// An error after some rows (e.g. the query was killed) fails the query; its
// partial rows are not logged as its result.
func TestRelay_ErrorInsideResultSet(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	exchange(t, client, server, query("SELECT id FROM users"),
		wire([]byte{1}), typedColumnDef("id", fieldTypeLong), eofPacket(autocommit),
		wire([]byte{1, '1'}), errPacket(1317, "70100", "Query execution was interrupted"))
	exchange(t, client, server, query("SELECT 2 AS b"),
		wire([]byte{1}), typedColumnDef("b", fieldTypeLong), eofPacket(autocommit), wire([]byte{1, '2'}), eofPacket(autocommit))

	got := logs()
	if len(got) != 2 {
		t.Fatalf("got %d entries, want 2: %+v", len(got), got)
	}
	if got[0].Success || got[0].Error != "Query execution was interrupted" || len(got[0].Data) != 0 {
		t.Errorf("first entry %+v, want failed without rows", got[0])
	}
	if got[1].Query != "SELECT 2 AS b" || dataJSON(got[1]) != `[{"b":2}]` {
		t.Errorf("second entry %+v, want its own row", got[1])
	}
}

// A result set without rows is still the query's last result set: the query
// is logged with no rows, not with an earlier statement's rows.
func TestRelay_BatchEndingInEmptyResultSet(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	exchange(t, client, server, query("SELECT 1 AS a; SELECT id FROM users WHERE false"),
		wire([]byte{1}), typedColumnDef("a", fieldTypeLong), eofPacket(autocommit), wire([]byte{1, '1'}),
		eofPacket(autocommit|serverMoreResultsExists),
		wire([]byte{1}), typedColumnDef("id", fieldTypeLong), eofPacket(autocommit), eofPacket(autocommit))

	got := logs()
	if len(got) != 1 || !got[0].Success || got[0].RowsAffected != 0 || len(got[0].Data) != 0 {
		t.Errorf("got %+v, want one successful entry with no rows", got)
	}
}

// A prepared statement is logged when it runs, with its SQL and its binary
// rows decoded. The PREPARE reply's parameter and column definitions are
// skipped, not read as a result set.
func TestRelay_PreparedStatement(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	sql := "SELECT id, name FROM users WHERE id = ?"
	prepareOK := []byte{okHeader, 7, 0, 0, 0, 2, 0, 1, 0, 0, 0, 0} // statement 7, 2 columns, 1 parameter
	exchange(t, client, server, wire(append([]byte{comStmtPrepare}, sql...)),
		wire(prepareOK), typedColumnDef("?", fieldTypeLongLong), eofPacket(autocommit),
		typedColumnDef("id", fieldTypeLong), typedColumnDef("name", fieldTypeVarString), eofPacket(autocommit))

	execute := []byte{comStmtExecute, 7, 0, 0, 0, 0, 1, 0, 0, 0}
	exchange(t, client, server, wire(execute),
		wire([]byte{2}), typedColumnDef("id", fieldTypeLong), typedColumnDef("name", fieldTypeVarString), eofPacket(autocommit),
		wire(binaryRow(2, []byte{7, 0, 0, 0}, []byte{3, 'a', 'd', 'a'})), eofPacket(autocommit))

	got := logs()
	if len(got) != 1 {
		t.Fatalf("got %d entries, want only the execution: %+v", len(got), got)
	}
	if got[0].Query != sql || !got[0].Success || got[0].RowsAffected != 1 || dataJSON(got[0]) != `[{"id":7,"name":"ada"}]` {
		t.Errorf("got %+v, want the statement's SQL and row", got[0])
	}
}

// A row larger than 250 bytes (a 2-byte length) that arrives in two reads is
// logged whole.
func TestRelay_LargeRowSplitAcrossReads(t *testing.T) {
	logger, logs := recordingLogger(t)
	client, server := startRelay(t, logger)

	long := strings.Repeat("x", 300)
	row := wire(append([]byte{0xfc, byte(len(long)), byte(len(long) >> 8)}, long...))
	exchange(t, client, server, query("SELECT bio FROM users"),
		wire([]byte{1}), typedColumnDef("bio", fieldTypeVarString), eofPacket(autocommit),
		row[:100], row[100:], eofPacket(autocommit))

	got := logs()
	if len(got) != 1 || len(got[0].Data) != 1 || got[0].Data[0]["bio"] != long {
		t.Errorf("got %+v, want the whole 300-byte value", got)
	}
}

// The handshake hides TLS, compression and DEPRECATE_EOF from both sides,
// relays an auth switch, and ends at the server's OK.
func TestRelayHandshake_HidesCapabilitiesAndRelaysAuth(t *testing.T) {
	clientSide, proxyClient := net.Pipe()
	proxyUpstream, serverSide := net.Pipe()
	defer clientSide.Close()
	defer serverSide.Close()
	done := make(chan error, 1)
	go func() { done <- (&Proxy{}).relayHandshake(proxyClient, proxyUpstream) }()
	clientSide.SetDeadline(time.Now().Add(2 * time.Second))
	serverSide.SetDeadline(time.Now().Add(2 * time.Second))

	const protocol41 = 0x0200
	caps := uint32(protocol41) | uint32(hiddenCapabilities)
	greeting := func(caps uint32) []byte {
		g := append([]byte{0x0a}, "8.0.36\x00"...)
		g = append(g, make([]byte, 4+8+1)...) // connection ID, auth data, filler
		g = binary.LittleEndian.AppendUint16(g, uint16(caps))
		g = append(g, 0x21, 2, 0) // charset, status
		return binary.LittleEndian.AppendUint16(g, uint16(caps>>16))
	}
	go serverSide.Write(wire(greeting(caps)))
	got, err := readPacket(clientSide)
	if err != nil {
		t.Fatal(err)
	}
	if string(got.payload) != string(greeting(protocol41)) {
		t.Errorf("client was offered hidden capabilities: %x", got.payload)
	}

	// A client that asks for TLS and DEPRECATE_EOF anyway
	response := binary.LittleEndian.AppendUint32(nil, caps)
	response = append(response, "rest of the handshake response"...)
	go clientSide.Write(wire(response))
	fwd, err := readPacket(serverSide)
	if err != nil {
		t.Fatal(err)
	}
	if c := binary.LittleEndian.Uint32(fwd.payload); c != protocol41 {
		t.Errorf("server got capabilities %#x, want only %#x", c, protocol41)
	}

	// Auth switch: the client answers, then the server accepts
	go serverSide.Write(wire(append([]byte{0xfe}, "mysql_native_password\x00salt"...)))
	if _, err := readPacket(clientSide); err != nil {
		t.Fatal(err)
	}
	go clientSide.Write(wire([]byte("scrambled")))
	if p, err := readPacket(serverSide); err != nil || string(p.payload) != "scrambled" {
		t.Fatalf("server got %v, %v; want the client's auth data", p, err)
	}
	go serverSide.Write(wire(okPacket(0, autocommit).payload))
	if _, err := readPacket(clientSide); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Errorf("handshake failed: %v", err)
	}
}

// A failed login is passed to the client and ends the handshake with the
// server's message.
func TestRelayHandshake_AuthError(t *testing.T) {
	clientSide, proxyClient := net.Pipe()
	proxyUpstream, serverSide := net.Pipe()
	defer clientSide.Close()
	defer serverSide.Close()
	done := make(chan error, 1)
	go func() { done <- (&Proxy{}).relayHandshake(proxyClient, proxyUpstream) }()
	go io.Copy(io.Discard, clientSide)

	serverSide.SetDeadline(time.Now().Add(2 * time.Second))
	serverSide.Write(wire(append([]byte{0x0a}, "8.0.36\x00"...)))
	go clientSide.Write(wire([]byte{0, 0, 0, 0}))
	if _, err := readPacket(serverSide); err != nil {
		t.Fatal(err)
	}
	serverSide.Write(errPacket(1045, "28000", "Access denied for user 'app'"))

	select {
	case err := <-done:
		if err == nil || !strings.Contains(err.Error(), "Access denied for user 'app'") {
			t.Errorf("got %v, want the server's auth error", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("handshake didn't end")
	}
}
