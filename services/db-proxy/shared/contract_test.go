package shared

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// The db-proxy's /logs/database body, compared as JSON to the file Control
// Tower's sidecar-payloads.contract.spec.ts runs through its DTO, so a renamed
// field fails one side.
func TestContract_DatabaseLog(t *testing.T) {
	duration := 3
	msg := DatabaseLogMessage{
		LogID:          "4b1d8e07c2a9f316",
		InstanceID:     "cmi8k2v1x0003s8f4d2q7h9za",
		InstanceItemID: "item-orders-db",
		DatabaseType:   "postgres",
		DatabaseName:   "orders-db",
		Query:          "SELECT id, status, total FROM orders WHERE customer_id = $1",
		Params:         map[string]interface{}{"$1": "cus_77"},
		Success:        true,
		Data: []map[string]interface{}{
			{"id": 1042, "status": "pending", "total": 49.99},
			{"id": 1043, "status": "paid", "total": 12.5},
		},
		RowsAffected: 2,
		Duration:     &duration,
		Timestamp:    "2026-12-12T10:15:02.280Z",
	}

	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "shared", "contracts", "logs-database.json"))
	if err != nil {
		t.Fatalf("read contract: %v", err)
	}
	got, err := json.Marshal(msg)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	var want, have interface{}
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatalf("parse contract: %v", err)
	}
	if err := json.Unmarshal(got, &have); err != nil {
		t.Fatalf("parse sent body: %v", err)
	}
	if !reflect.DeepEqual(have, want) {
		t.Errorf("sent body does not match contract\n got: %s\nwant: %s", got, raw)
	}
}
