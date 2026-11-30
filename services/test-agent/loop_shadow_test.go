package main

import (
	"testing"
	"time"
)

// A loop variable with the same name as an outer one: inside the inner loop
// it is the inner value, and afterwards the outer value is back. Before, the
// inner loop's {{x}} was resolved with the outer value, and the inner loop
// deleted x when it ended
func TestBlockLoop_InnerVariableShadowsOuter(t *testing.T) {
	now := time.Now()
	buf := NewStepLogBuffer()
	varCtx := NewVariableContext()
	varCtx.Set("x", "before")
	sv := NewStepValidator(buf, varCtx)

	step := TestStep{
		Action: StepAction{Type: "wait"},
		Assertions: []AssertionBlock{
			{
				ForEach: &ForEachLoop{
					Items: []interface{}{"a", "b"},
					As:    "x",
					Assertions: LoopAssertions{Blocks: []AssertionBlock{
						{
							ForEach: &ForEachLoop{
								Items: []interface{}{"one", "two"},
								As:    "x",
								Assertions: LoopAssertions{Flat: []Assertion{
									{Path: "$.variables.x", Operator: "eq", Value: "{{x}}"},
									{Path: "$.variables.x", Operator: "ne", Value: "a"},
									{Path: "$.variables.x", Operator: "ne", Value: "b"},
								}},
							},
						},
						{Assertions: []Assertion{
							{Path: "$.variables.x", Operator: "eq", Value: "{{x}}"},
							{Path: "$.variables.x", Operator: "ne", Value: "two"},
						}},
					}},
				},
			},
			{Assertions: []Assertion{
				{Path: "$.variables.x", Operator: "eq", Value: "before"},
			}},
		},
	}
	stepExec := StepExecution{
		StartTime: now.Add(-200 * time.Millisecond).Format(time.RFC3339Nano),
		EndTime:   now.Add(200 * time.Millisecond).Format(time.RFC3339Nano),
	}

	results, passed := sv.validateStep(step, step.Action, stepExec, nil)
	for _, r := range results {
		if !r.Passed {
			t.Errorf("path=%v op=%s expected=%v actual=%v err=%s", r.Path, r.Operator, r.Expected, r.Actual, r.Error)
		}
	}
	if !passed {
		t.Error("want the step to pass")
	}
	// 2 outer × (2 inner × 3 + 2) + 1
	if len(results) != 17 {
		t.Errorf("got %d results, want 17", len(results))
	}
	if v, _ := varCtx.Get("x"); v != "before" {
		t.Errorf("x after the loops is %v, want before", v)
	}
}
