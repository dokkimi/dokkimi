package main

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"
)

// fakeSQL stands in for the db-proxy connection behind a *sql.DB, so the
// executors' own work (choosing query vs exec, shaping rows and errors) runs
// for real. It answers every query with the same rows.
type fakeSQL struct {
	columns  []string
	types    []string // DatabaseTypeName per column, as the driver reports it
	rows     [][]driver.Value
	affected int64
	queryErr error // returned by QueryContext and ExecContext
	iterErr  error // returned by Next after the rows, instead of io.EOF

	queries []string
	args    [][]driver.Value
}

func (f *fakeSQL) Connect(context.Context) (driver.Conn, error) { return fakeConn{f}, nil }
func (f *fakeSQL) Driver() driver.Driver                        { return nil }

type fakeConn struct{ f *fakeSQL }

func (c fakeConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("not supported") }
func (c fakeConn) Close() error                        { return nil }
func (c fakeConn) Begin() (driver.Tx, error)           { return nil, errors.New("not supported") }

func (c fakeConn) record(query string, args []driver.NamedValue) {
	c.f.queries = append(c.f.queries, query)
	var vals []driver.Value
	for _, a := range args {
		vals = append(vals, a.Value)
	}
	c.f.args = append(c.f.args, vals)
}

func (c fakeConn) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	c.record(query, args)
	if c.f.queryErr != nil {
		return nil, c.f.queryErr
	}
	return &fakeRows{f: c.f}, nil
}

func (c fakeConn) ExecContext(_ context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	c.record(query, args)
	if c.f.queryErr != nil {
		return nil, c.f.queryErr
	}
	return driver.RowsAffected(c.f.affected), nil
}

type fakeRows struct {
	f *fakeSQL
	i int
}

func (r *fakeRows) Columns() []string                       { return r.f.columns }
func (r *fakeRows) Close() error                            { return nil }
func (r *fakeRows) ColumnTypeDatabaseTypeName(i int) string { return r.f.types[i] }
func (r *fakeRows) Next(dest []driver.Value) error {
	if r.i >= len(r.f.rows) {
		if r.f.iterErr != nil {
			return r.f.iterErr
		}
		return io.EOF
	}
	copy(dest, r.f.rows[r.i])
	r.i++
	return nil
}

// sqlEngines runs a test against both wire-protocol SQL executors, with f
// installed as the connection pool for the database "orders-db".
var sqlEngines = []struct {
	dbType  string
	install func(e *DatabaseQueryExecutor, f *fakeSQL)
}{
	{"postgres", func(e *DatabaseQueryExecutor, f *fakeSQL) { e.pgPools["orders-db"] = sql.OpenDB(f) }},
	{"mysql", func(e *DatabaseQueryExecutor, f *fakeSQL) { e.mysqlPools["orders-db"] = sql.OpenDB(f) }},
}

func newSQLExecutor(t *testing.T, dbType string) *DatabaseQueryExecutor {
	t.Helper()
	e := NewDatabaseQueryExecutor("http://127.0.0.1:1", map[string]DatabaseInfo{
		"orders-db": {Type: dbType, User: "app", Password: "secret", Database: "orders", InstanceItemID: "item-db"},
	}, "inst")
	t.Cleanup(e.Close)
	return e
}

func TestSQLExecutors_SelectShapesRowsByColumn(t *testing.T) {
	for _, engine := range sqlEngines {
		t.Run(engine.dbType, func(t *testing.T) {
			// Both drivers hand numeric columns over as text bytes
			numericType := map[string]string{"postgres": "NUMERIC", "mysql": "DECIMAL"}[engine.dbType]
			f := &fakeSQL{
				columns: []string{"id", "total", "status", "note"},
				types:   []string{"INT8", numericType, "TEXT", "TEXT"},
				rows: [][]driver.Value{
					{int64(1), []byte("19.99"), "paid", nil},
					{int64(2), []byte("5"), "open", "gift"},
				},
			}
			e := newSQLExecutor(t, engine.dbType)
			engine.install(e, f)

			res, err := e.ExecuteQuery(context.Background(), engine.dbType, "orders-db", "  select * from orders", nil)
			if err != nil {
				t.Fatalf("ExecuteQuery() error = %v", err)
			}
			if !res.Success || res.Error != "" || res.RowsAffected != 2 || len(res.Data) != 2 {
				t.Fatalf("got %+v, want 2 rows", res)
			}
			first := res.Data[0]
			if first["id"] != int64(1) || first["total"] != 19.99 || first["status"] != "paid" || first["note"] != nil {
				t.Errorf("first row = %#v", first)
			}
			if res.Data[1]["note"] != "gift" {
				t.Errorf("second row = %#v", res.Data[1])
			}
		})
	}
}

func TestSQLExecutors_EmptyResultSetSucceedsWithNoRows(t *testing.T) {
	for _, engine := range sqlEngines {
		t.Run(engine.dbType, func(t *testing.T) {
			f := &fakeSQL{columns: []string{"id"}, types: []string{"INT8"}}
			e := newSQLExecutor(t, engine.dbType)
			engine.install(e, f)

			res, err := e.ExecuteQuery(context.Background(), engine.dbType, "orders-db", "SELECT id FROM orders WHERE id = 0", nil)
			if err != nil || !res.Success || len(res.Data) != 0 || res.RowsAffected != 0 {
				t.Errorf("got %+v, %v; want success with no rows", res, err)
			}
		})
	}
}

func TestSQLExecutors_WritesReportRowsAffected(t *testing.T) {
	for _, engine := range sqlEngines {
		t.Run(engine.dbType, func(t *testing.T) {
			f := &fakeSQL{affected: 3}
			e := newSQLExecutor(t, engine.dbType)
			engine.install(e, f)

			res, err := e.ExecuteQuery(context.Background(), engine.dbType, "orders-db", "UPDATE orders SET status = 'shipped'", nil)
			if err != nil || !res.Success || res.RowsAffected != 3 || len(res.Data) != 0 {
				t.Errorf("got %+v, %v; want success with 3 rows affected", res, err)
			}
		})
	}
}

// INSERT ... RETURNING gives rows back on postgres, so it must be read as a query
func TestPostgresExecutor_ReturningReadsRows(t *testing.T) {
	f := &fakeSQL{columns: []string{"id"}, types: []string{"INT4"}, rows: [][]driver.Value{{int64(42)}}}
	e := newSQLExecutor(t, "postgres")
	e.pgPools["orders-db"] = sql.OpenDB(f)

	res, err := e.ExecuteQuery(context.Background(), "postgres", "orders-db",
		"INSERT INTO orders (status) VALUES ($1) RETURNING id", map[string]interface{}{"1": "open"})
	if err != nil || len(res.Data) != 1 || res.Data[0]["id"] != int64(42) {
		t.Fatalf("got %+v, %v; want the returned id", res, err)
	}
	if len(f.args) != 1 || len(f.args[0]) != 1 || f.args[0][0] != "open" {
		t.Errorf("driver got args %v, want [open]", f.args)
	}
}

// A WITH or SHOW statement returns rows on mysql, so it must be read as a query
func TestMysqlExecutor_ReadStatementsBesidesSelect(t *testing.T) {
	for _, query := range []string{"WITH t AS (SELECT 1 AS n) SELECT n FROM t", "SHOW TABLES", "DESCRIBE orders", "EXPLAIN SELECT 1"} {
		t.Run(strings.Fields(query)[0], func(t *testing.T) {
			f := &fakeSQL{columns: []string{"n"}, types: []string{"BIGINT"}, rows: [][]driver.Value{{[]byte("1")}}}
			e := newSQLExecutor(t, "mysql")
			e.mysqlPools["orders-db"] = sql.OpenDB(f)

			res, err := e.ExecuteQuery(context.Background(), "mariadb", "orders-db", query, nil)
			if err != nil || len(res.Data) != 1 || res.Data[0]["n"] != int64(1) {
				t.Errorf("got %+v, %v; want one row", res, err)
			}
		})
	}
}

// A failed query returns a result as well as an error: the step shows it as
// $.response.success false and $.response.error, and doesn't retry it
func TestSQLExecutors_FailuresAreShapedForAssertions(t *testing.T) {
	for _, engine := range sqlEngines {
		for _, tc := range []struct {
			name    string
			query   string
			f       *fakeSQL
			wantErr string
		}{
			{"read fails", "SELECT * FROM missing", &fakeSQL{queryErr: errors.New(`relation "missing" does not exist`)},
				`query execution failed: relation "missing" does not exist`},
			{"write fails", "DELETE FROM orders", &fakeSQL{queryErr: errors.New("permission denied")},
				"query execution failed: permission denied"},
			{"rows break off", "SELECT id FROM orders", &fakeSQL{columns: []string{"id"}, types: []string{"INT8"},
				rows: [][]driver.Value{{int64(1)}}, iterErr: errors.New("connection reset")},
				"row iteration error: connection reset"},
		} {
			t.Run(engine.dbType+"/"+tc.name, func(t *testing.T) {
				e := newSQLExecutor(t, engine.dbType)
				engine.install(e, tc.f)

				res, err := e.ExecuteQuery(context.Background(), engine.dbType, "orders-db", tc.query, nil)
				if err == nil || err.Error() != tc.wantErr {
					t.Errorf("error = %v, want %q", err, tc.wantErr)
				}
				if res == nil || res.Success || res.Error != tc.wantErr || len(res.Data) != 0 {
					t.Errorf("result = %+v, want a failed result carrying the error", res)
				}
			})
		}
	}
}

// Nothing listens on the db-proxy port: the query fails with the driver's
// connection error, through the real drivers
func TestSQLExecutors_UnreachableDatabase(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()

	for _, dbType := range []string{"postgres", "mysql"} {
		t.Run(dbType, func(t *testing.T) {
			e := NewDatabaseQueryExecutor("http://127.0.0.1:1", map[string]DatabaseInfo{
				"127.0.0.1": {Type: dbType, User: "app", Password: "secret", Database: "orders", Port: port},
			}, "inst")
			defer e.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()

			res, err := e.ExecuteQuery(ctx, dbType, "127.0.0.1", "SELECT 1", nil)
			if err == nil || res == nil || res.Success {
				t.Fatalf("got %+v, %v; want a failed result", res, err)
			}
			if !strings.Contains(res.Error, "connection refused") || !strings.Contains(res.Error, strconv.Itoa(port)) {
				t.Errorf("error = %q, want the refused connection to port %d", res.Error, port)
			}
		})
	}
}

func TestExecuteDbQueryStep_ShapesTheStepResponse(t *testing.T) {
	t.Run("rows", func(t *testing.T) {
		f := &fakeSQL{columns: []string{"id"}, types: []string{"INT8"}, rows: [][]driver.Value{{int64(7)}, {int64(8)}}}
		dbe := newSQLExecutor(t, "postgres")
		dbe.pgPools["orders-db"] = sql.OpenDB(f)
		executor := NewTestExecutor("http://unused", time.Second, dbe, nil)

		doc, err := executor.executeDbQueryStep(context.Background(), StepAction{Type: "dbQuery", Database: "orders-db", Query: "SELECT id FROM orders"}, 0)
		if err != nil {
			t.Fatalf("executeDbQueryStep() error = %v", err)
		}
		r := ValidateAssertion(Assertion{Path: "$.response.data[1].id", Operator: "eq", Value: float64(8)}, map[string]interface{}{"response": doc})
		if !r.Passed || doc["success"] != true || doc["rowsAffected"] != int64(2) || doc["error"] != nil {
			t.Errorf("doc = %#v, assertion on data[1].id = %+v", doc, r)
		}
	})

	t.Run("failed query is a response, sent once", func(t *testing.T) {
		f := &fakeSQL{queryErr: errors.New(`duplicate key value violates unique constraint "orders_pkey"`)}
		dbe := newSQLExecutor(t, "postgres")
		dbe.pgPools["orders-db"] = sql.OpenDB(f)
		executor := NewTestExecutor("http://unused", time.Second, dbe, nil)

		doc, err := executor.executeDbQueryStep(context.Background(), StepAction{Type: "dbQuery", Database: "orders-db", Query: "INSERT INTO orders (id) VALUES (1)"}, 0)
		if err != nil {
			t.Fatalf("executeDbQueryStep() error = %v, want the failure in the response", err)
		}
		if doc["success"] != false || !strings.Contains(doc["error"].(string), "orders_pkey") {
			t.Errorf("doc = %#v, want success false and the error", doc)
		}
		if len(f.queries) != 1 {
			t.Errorf("query sent %d times, want once", len(f.queries))
		}
	})

	t.Run("unknown database", func(t *testing.T) {
		executor := NewTestExecutor("http://unused", time.Second, newSQLExecutor(t, "postgres"), nil)
		_, err := executor.executeDbQueryStep(context.Background(), StepAction{Type: "dbQuery", Database: "nosuch", Query: "SELECT 1"}, 0)
		if err == nil || !strings.Contains(err.Error(), "'nosuch' not found") {
			t.Errorf("error = %v, want the unknown database named", err)
		}
	})
}
