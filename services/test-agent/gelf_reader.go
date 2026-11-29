package main

import (
	"bytes"
	"compress/gzip"
	"compress/zlib"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"time"

	"github.com/Graylog2/go-gelf/gelf"
)

const (
	gelfMaxChunks      = 128             // the GELF limit
	gelfChunkTimeout   = 5 * time.Second // a message missing chunks is dropped after this
	gelfChunkHeaderLen = 12              // magic (2), message ID (8), sequence (1), count (1)
)

// gelfReader reads GELF messages from UDP, putting a chunked message back
// together by its message ID. Before, go-gelf's reader mixed up the chunks of
// messages that arrived interleaved (two services logging long lines at
// once): both lines were lost, or it panicked with an index out of range and
// the test agent died without reporting the run.
type gelfReader struct {
	conn    net.PacketConn
	partial map[[8]byte]*gelfPartial
	now     func() time.Time
}

type gelfPartial struct {
	chunks   [][]byte
	received int
	started  time.Time
}

func newGelfReader(addr string) (*gelfReader, error) {
	conn, err := net.ListenPacket("udp", addr)
	if err != nil {
		return nil, err
	}
	return &gelfReader{
		conn:    conn,
		partial: make(map[[8]byte]*gelfPartial),
		now:     time.Now,
	}, nil
}

func (r *gelfReader) Addr() string { return r.conn.LocalAddr().String() }

func (r *gelfReader) Close() error { return r.conn.Close() }

// ReadMessage returns the next whole message. An error is a read error on
// the socket, or a message that couldn't be decoded.
func (r *gelfReader) ReadMessage() (*gelf.Message, error) {
	buf := make([]byte, 65536)
	for {
		n, _, err := r.conn.ReadFrom(buf)
		if err != nil {
			return nil, err
		}
		// A copy: the buffer is reused for the next datagram
		if data, whole := r.add(append([]byte(nil), buf[:n]...)); whole {
			return decodeGelf(data)
		}
	}
}

// add takes one datagram and returns a message once it is whole
func (r *gelfReader) add(datagram []byte) ([]byte, bool) {
	if len(datagram) < 2 || datagram[0] != 0x1e || datagram[1] != 0x0f {
		return datagram, true
	}
	if len(datagram) < gelfChunkHeaderLen {
		return nil, false
	}
	var id [8]byte
	copy(id[:], datagram[2:10])
	seq, count := int(datagram[10]), int(datagram[11])
	if count == 0 || count > gelfMaxChunks || seq >= count {
		return nil, false
	}

	now := r.now()
	for key, p := range r.partial {
		if now.Sub(p.started) > gelfChunkTimeout {
			delete(r.partial, key)
		}
	}

	p := r.partial[id]
	if p == nil {
		p = &gelfPartial{chunks: make([][]byte, count), started: now}
		r.partial[id] = p
	} else if len(p.chunks) != count {
		// Chunks of one message that disagree on their count
		delete(r.partial, id)
		return nil, false
	}
	if p.chunks[seq] == nil {
		p.chunks[seq] = datagram[gelfChunkHeaderLen:]
		p.received++
	}
	if p.received < count {
		return nil, false
	}
	delete(r.partial, id)
	return bytes.Join(p.chunks, nil), true
}

// decodeGelf parses a whole message: JSON, gzip'd or zlib'd JSON
func decodeGelf(data []byte) (*gelf.Message, error) {
	var reader io.Reader = bytes.NewReader(data)
	var err error
	switch {
	case len(data) >= 2 && data[0] == 0x1f && data[1] == 0x8b:
		reader, err = gzip.NewReader(bytes.NewReader(data))
	case len(data) >= 2 && data[0] == 0x78 && (int(data[0])*256+int(data[1]))%31 == 0:
		reader, err = zlib.NewReader(bytes.NewReader(data))
	}
	if err != nil {
		return nil, fmt.Errorf("decompress: %w", err)
	}
	msg := new(gelf.Message)
	if err := json.NewDecoder(reader).Decode(msg); err != nil {
		return nil, fmt.Errorf("decode: %w", err)
	}
	return msg, nil
}
