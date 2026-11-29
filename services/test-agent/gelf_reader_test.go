package main

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"net"
	"strings"
	"testing"
	"time"
)

func gelfJSON(t *testing.T, short string) []byte {
	t.Helper()
	data, err := json.Marshal(map[string]interface{}{
		"version": "1.1", "host": "h", "short_message": short, "timestamp": 1.5, "_tag": "svc",
	})
	if err != nil {
		t.Fatal(err)
	}
	return data
}

// chunk splits data into GELF chunks of the given size
func chunk(id byte, data []byte, size int) [][]byte {
	var parts [][]byte
	for len(data) > 0 {
		n := size
		if n > len(data) {
			n = len(data)
		}
		parts = append(parts, data[:n])
		data = data[n:]
	}
	var datagrams [][]byte
	for i, part := range parts {
		header := []byte{0x1e, 0x0f, id, 0, 0, 0, 0, 0, 0, 0, byte(i), byte(len(parts))}
		datagrams = append(datagrams, append(header, part...))
	}
	return datagrams
}

func testReader() *gelfReader {
	return &gelfReader{partial: make(map[[8]byte]*gelfPartial), now: time.Now}
}

func whole(t *testing.T, r *gelfReader, datagrams ...[]byte) []string {
	t.Helper()
	var got []string
	for _, d := range datagrams {
		if data, ok := r.add(d); ok {
			msg, err := decodeGelf(data)
			if err != nil {
				t.Fatalf("decode: %v", err)
			}
			got = append(got, msg.Short)
		}
	}
	return got
}

// Before, two messages' chunks arriving interleaved were mixed up: both lines
// were lost, or, with different chunk counts, the agent panicked
func TestGelfInterleavedChunks(t *testing.T) {
	a := chunk(1, gelfJSON(t, "first "+strings.Repeat("a", 300)), 100)
	b := chunk(2, gelfJSON(t, "second "+strings.Repeat("b", 120)), 100)
	if len(a) == len(b) {
		t.Fatalf("want different chunk counts, got %d and %d", len(a), len(b))
	}
	var interleaved [][]byte
	for i := 0; i < len(a) || i < len(b); i++ {
		if i < len(b) {
			interleaved = append(interleaved, b[len(b)-1-i]) // out of order too
		}
		if i < len(a) {
			interleaved = append(interleaved, a[i])
		}
	}

	got := whole(t, testReader(), interleaved...)
	if len(got) != 2 || !strings.HasPrefix(got[0], "second ") || !strings.HasPrefix(got[1], "first ") {
		t.Errorf("got %d messages: %.20q", len(got), got)
	}
}

func TestGelfLostChunkDropsOnlyThatMessage(t *testing.T) {
	r := testReader()
	now := time.Now()
	r.now = func() time.Time { return now }
	lost := chunk(1, gelfJSON(t, strings.Repeat("x", 300)), 100)
	whole(t, r, lost[0], lost[2]) // lost[1] never arrives

	now = now.Add(gelfChunkTimeout + time.Second)
	got := whole(t, r, chunk(2, gelfJSON(t, "next"), 100)...)
	if len(got) != 1 || got[0] != "next" {
		t.Errorf("got %q, want [next]", got)
	}
	if len(r.partial) != 0 {
		t.Errorf("%d partial messages kept, want the expired one dropped", len(r.partial))
	}
}

func TestGelfIgnoresBadChunkHeaders(t *testing.T) {
	r := testReader()
	for _, d := range [][]byte{
		{0x1e, 0x0f, 1}, // too short
		{0x1e, 0x0f, 1, 0, 0, 0, 0, 0, 0, 0, 3, 2, 'x'},   // sequence past the count
		{0x1e, 0x0f, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 'x'},   // no chunks
		{0x1e, 0x0f, 1, 0, 0, 0, 0, 0, 0, 0, 0, 200, 'x'}, // over the limit
	} {
		if _, ok := r.add(d); ok {
			t.Errorf("%v accepted", d)
		}
	}
	// A count that changes within one message
	r.add([]byte{0x1e, 0x0f, 9, 0, 0, 0, 0, 0, 0, 0, 0, 2, 'x'})
	if _, ok := r.add([]byte{0x1e, 0x0f, 9, 0, 0, 0, 0, 0, 0, 0, 1, 3, 'y'}); ok {
		t.Error("a message with two counts was accepted")
	}
}

func TestGelfDecodesCompressed(t *testing.T) {
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	zw.Write(gelfJSON(t, "zipped"))
	zw.Close()
	got := whole(t, testReader(), chunk(1, buf.Bytes(), 20)...)
	if len(got) != 1 || got[0] != "zipped" {
		t.Errorf("got %q", got)
	}
}

func TestGelfReaderOverUDP(t *testing.T) {
	r, err := newGelfReader("127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	conn, err := net.Dial("udp", r.Addr())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	for _, d := range chunk(4, gelfJSON(t, strings.Repeat("u", 500)), 128) {
		conn.Write(d)
	}

	msg, err := r.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	if len(msg.Short) != 500 || msg.Extra["_tag"] != "svc" {
		t.Errorf("got %d chars, tag %v", len(msg.Short), msg.Extra["_tag"])
	}
}
