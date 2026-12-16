package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestParseRedisCommand(t *testing.T) {
	t.Run("simple command", func(t *testing.T) {
		args := parseRedisCommand("GET mykey")
		assertArgs(t, args, []string{"GET", "mykey"})
	})

	t.Run("quoted value", func(t *testing.T) {
		args := parseRedisCommand(`SET mykey "hello world"`)
		assertArgs(t, args, []string{"SET", "mykey", "hello world"})
	})

	t.Run("empty quoted string", func(t *testing.T) {
		args := parseRedisCommand(`SET mykey ""`)
		assertArgs(t, args, []string{"SET", "mykey", ""})
	})

	t.Run("empty quoted string in middle", func(t *testing.T) {
		args := parseRedisCommand(`MSET key1 "" key2 value2`)
		assertArgs(t, args, []string{"MSET", "key1", "", "key2", "value2"})
	})

	t.Run("multiple spaces between args", func(t *testing.T) {
		args := parseRedisCommand("GET   mykey")
		assertArgs(t, args, []string{"GET", "mykey"})
	})

	t.Run("leading and trailing whitespace", func(t *testing.T) {
		args := parseRedisCommand("  GET mykey  ")
		assertArgs(t, args, []string{"GET", "mykey"})
	})

	t.Run("quoted string with spaces", func(t *testing.T) {
		args := parseRedisCommand(`HSET user:1 name "John Doe" age 30`)
		assertArgs(t, args, []string{"HSET", "user:1", "name", "John Doe", "age", "30"})
	})

	t.Run("single arg command", func(t *testing.T) {
		args := parseRedisCommand("PING")
		assertArgs(t, args, []string{"PING"})
	})

	t.Run("empty string returns empty", func(t *testing.T) {
		args := parseRedisCommand("")
		if len(args) != 0 {
			t.Errorf("expected empty, got %v", args)
		}
	})

	t.Run("only spaces returns empty", func(t *testing.T) {
		args := parseRedisCommand("   ")
		if len(args) != 0 {
			t.Errorf("expected empty, got %v", args)
		}
	})

	t.Run("multiple quoted strings", func(t *testing.T) {
		args := parseRedisCommand(`SET "my key" "my value"`)
		assertArgs(t, args, []string{"SET", "my key", "my value"})
	})

	t.Run("adjacent empty quoted strings", func(t *testing.T) {
		args := parseRedisCommand(`MSET "" ""`)
		assertArgs(t, args, []string{"MSET", "", ""})
	})
}

func assertArgs(t *testing.T, got, want []string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("expected %d args %v, got %d args %v", len(want), want, len(got), got)
	}
	for i := range got {
		if got[i] != want[i] {
			t.Errorf("arg[%d]: expected %q, got %q", i, want[i], got[i])
		}
	}
}

func TestNormalizeRedisResult(t *testing.T) {
	tests := []struct {
		name    string
		command string
		reply   interface{}
		want    []map[string]interface{}
	}{
		{"single value is one row", "GET", "Alice", []map[string]interface{}{{"value": "Alice"}}},
		{"integer reply", "INCR", int64(3), []map[string]interface{}{{"value": int64(3)}}},
		{"list is one row per element", "LRANGE", []interface{}{"a", "b"}, []map[string]interface{}{{"value": "a"}, {"value": "b"}}},
		{"empty list is no rows", "LRANGE", []interface{}{}, []map[string]interface{}{}},
		{"HGETALL pairs are one row of fields", "HGETALL", []interface{}{"name", "Alice", "role", "admin"},
			[]map[string]interface{}{{"name": "Alice", "role": "admin"}}},
		{"odd-length HGETALL reply stays a list", "HGETALL", []interface{}{"name", "Alice", "role"},
			[]map[string]interface{}{{"value": "name"}, {"value": "Alice"}, {"value": "role"}}},
		{"pairs from another command stay a list", "MGET", []interface{}{"k", "v"}, []map[string]interface{}{{"value": "k"}, {"value": "v"}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := normalizeRedisResult(tt.command, tt.reply); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("normalizeRedisResult() = %v, want %v", got, tt.want)
			}
		})
	}
}

// fakeRedis serves RESP on a local port, answering the connection handshake
// as Redis 7 does and every other command with reply(proto, args), where proto
// is the protocol version the client asked for in HELLO. It returns the port
// and a function giving the commands received.
func fakeRedis(t *testing.T, reply func(proto int, args []string) string) (int, func() [][]string) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	var mu sync.Mutex
	var got [][]string
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				r := bufio.NewReader(conn)
				proto := 2 // until HELLO says otherwise, as in Redis
				for {
					header, err := r.ReadString('\n') // *<n>
					if err != nil {
						return
					}
					n, _ := strconv.Atoi(strings.TrimSpace(header[1:]))
					args := make([]string, n)
					for i := range args {
						r.ReadString('\n') // $<len>
						arg, _ := r.ReadString('\n')
						args[i] = strings.TrimSuffix(arg, "\r\n")
					}
					switch strings.ToUpper(args[0]) {
					case "HELLO":
						proto, _ = strconv.Atoi(args[1])
						if proto == 3 {
							conn.Write([]byte("%1\r\n$5\r\nproto\r\n:3\r\n"))
						} else {
							conn.Write([]byte("*2\r\n$5\r\nproto\r\n:2\r\n"))
						}
					case "CLIENT":
						conn.Write([]byte("+OK\r\n"))
					default:
						mu.Lock()
						got = append(got, args)
						mu.Unlock()
						conn.Write([]byte(reply(proto, args)))
					}
				}
			}()
		}
	}()
	return ln.Addr().(*net.TCPAddr).Port, func() [][]string {
		mu.Lock()
		defer mu.Unlock()
		return got
	}
}

func TestRedisExecutor_Replies(t *testing.T) {
	port, received := fakeRedis(t, func(proto int, args []string) string {
		switch args[0] {
		case "GET":
			if args[1] == "user:1" {
				return "$5\r\nAlice\r\n"
			}
			if proto == 3 {
				return "_\r\n" // the key doesn't exist
			}
			return "$-1\r\n"
		case "HGETALL":
			if proto == 3 {
				return "%2\r\n$4\r\nname\r\n$5\r\nAlice\r\n$4\r\nrole\r\n$5\r\nadmin\r\n"
			}
			return "*4\r\n$4\r\nname\r\n$5\r\nAlice\r\n$4\r\nrole\r\n$5\r\nadmin\r\n"
		case "LRANGE":
			return "*2\r\n$1\r\na\r\n$1\r\nb\r\n"
		case "SET":
			return "+OK\r\n"
		}
		return "-WRONGTYPE Operation against a key holding the wrong kind of value\r\n"
	})
	e := NewDatabaseQueryExecutor("http://127.0.0.1:1", map[string]DatabaseInfo{"127.0.0.1": {Type: "redis", Port: port}}, "inst")
	defer e.Close()
	run := func(query string) (*DBQueryResult, error) {
		return e.ExecuteQuery(context.Background(), "redis", "127.0.0.1", query, nil)
	}

	if res, err := run("GET user:1"); err != nil || !res.Success || !reflect.DeepEqual(res.Data, []map[string]interface{}{{"value": "Alice"}}) || res.RowsAffected != 1 {
		t.Errorf("GET of a key: got %+v, %v", res, err)
	}
	if res, err := run("GET user:404"); err != nil || !res.Success || len(res.Data) != 0 || res.Error != "" {
		t.Errorf("GET of a missing key: got %+v, %v; want success with no rows", res, err)
	}
	// Before, the client spoke RESP3, got HGETALL as a map, and returned
	// [{"value": {...}}]
	if res, err := run("HGETALL user:1"); err != nil || !reflect.DeepEqual(res.Data, []map[string]interface{}{{"name": "Alice", "role": "admin"}}) {
		t.Errorf("HGETALL: got %+v, %v; want one row of the hash's fields", res, err)
	}
	if res, err := run("LRANGE queue 0 -1"); err != nil || len(res.Data) != 2 || res.Data[1]["value"] != "b" {
		t.Errorf("LRANGE: got %+v, %v", res, err)
	}
	res, err := run("HGET user:1 name")
	if err == nil || res == nil || res.Success || !strings.Contains(res.Error, "WRONGTYPE") {
		t.Errorf("error reply: got %+v, %v; want a failed result carrying Redis's error", res, err)
	}

	run(`SET session:1 "logged in"`)
	cmds := received()
	if last := cmds[len(cmds)-1]; !reflect.DeepEqual(last, []string{"SET", "session:1", "logged in"}) {
		t.Errorf("server got %q, want the quoted value as one argument", last)
	}
}

func TestRedisExecutor_UnreachableDatabase(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()

	e := NewDatabaseQueryExecutor("http://127.0.0.1:1", map[string]DatabaseInfo{"127.0.0.1": {Type: "redis", Port: port}}, "inst")
	defer e.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	res, err := e.ExecuteQuery(ctx, "redis", "127.0.0.1", "GET user:1", nil)
	if err == nil || res == nil || res.Success || !strings.Contains(res.Error, "connection refused") {
		t.Errorf("got %+v, %v; want a failed result with the connection error", res, err)
	}
}

// An empty command never reaches the db-proxy, so the test-agent logs the
// failure to Control Tower itself
func TestRedisExecutor_EmptyCommandIsLoggedAsAFailure(t *testing.T) {
	logged := make(chan map[string]interface{}, 1)
	ct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]interface{}
		json.NewDecoder(r.Body).Decode(&body)
		if r.URL.Path == "/logs/database" {
			logged <- body
		}
	}))
	defer ct.Close()

	e := NewDatabaseQueryExecutor(ct.URL, map[string]DatabaseInfo{"cache": {Type: "redis", InstanceItemID: "item-cache"}}, "inst")
	defer e.Close()
	res, err := e.ExecuteQuery(context.Background(), "redis", "cache", "   ", nil)
	if err == nil || res != nil {
		t.Fatalf("got %+v, %v; want an error and no result", res, err)
	}
	select {
	case body := <-logged:
		if body["success"] != false || body["error"] != "empty Redis command" || body["instanceItemId"] != "item-cache" {
			t.Errorf("logged %v", body)
		}
	default:
		t.Error("nothing was logged to Control Tower")
	}
}
