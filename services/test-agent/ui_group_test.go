package main

import (
	"encoding/json"
	"testing"
)

// A group's sub-steps are inside its loop, like a test's steps. An extract
// sub-step, whose shape a step's extract doesn't accept, decodes too
func TestUISubStep_GroupWithStepsInsideTheLoop(t *testing.T) {
	wire := `{"forEach":{"items":["a","b"],"as":"x","steps":[{"click":"#{{x}}"},{"extract":{"label":{"from":"text","selector":"#l"}}}]}}`
	var s UISubStep
	if err := json.Unmarshal([]byte(wire), &s); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !s.IsGroup || s.ForEach == nil || s.ForEach.As != "x" {
		t.Fatalf("not a forEach group: %+v", s)
	}
	if len(s.ForEach.Steps) != 0 {
		t.Errorf("the loop's test steps were set: %+v", s.ForEach.Steps)
	}
	if len(s.Steps) != 2 || s.Steps[0].Kind != UISubClick || s.Steps[1].Kind != UISubExtract {
		t.Fatalf("sub-steps: %+v", s.Steps)
	}

	out, err := json.Marshal(s)
	if err != nil {
		t.Fatalf("encode: %v", err)
	}
	var again UISubStep
	if err := json.Unmarshal(out, &again); err != nil {
		t.Fatalf("decode %s: %v", out, err)
	}
	if !again.IsGroup || again.ForEach == nil || len(again.Steps) != 2 {
		t.Errorf("round trip lost the group: %s", out)
	}
	var shape map[string]map[string]interface{}
	if err := json.Unmarshal(out, &shape); err != nil || shape["forEach"]["steps"] == nil {
		t.Errorf("steps aren't inside the loop: %s", out)
	}
}
