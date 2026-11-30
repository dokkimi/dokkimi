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
				// The inner loop runs first, then the outer body's assertions
				ForEach: &ForEachLoop{
					Items: []interface{}{"a", "b"},
					As:    "x",
					ForEach: &ForEachLoop{
						Items: []interface{}{"one", "two"},
						As:    "x",
						Assertions: LoopAssertions{Flat: []Assertion{
							{Path: "$.variables.x", Operator: "eq", Value: "{{x}}"},
							{Path: "$.variables.x", Operator: "ne", Value: "a"},
							{Path: "$.variables.x", Operator: "ne", Value: "b"},
						}},
					},
					Assertions: LoopAssertions{Flat: []Assertion{
						{Path: "$.variables.x", Operator: "eq", Value: "{{x}}"},
						{Path: "$.variables.x", Operator: "ne", Value: "two"},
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

// A named assertion loop sets its result afterwards, as other loops do.
// Before, its name was removed when it ended
func TestBlockLoop_NamedLoopSetsItsResult(t *testing.T) {
	now := time.Now()
	varCtx := NewVariableContext()
	sv := NewStepValidator(NewStepLogBuffer(), varCtx)
	step := TestStep{
		Action: StepAction{Type: "wait"},
		Assertions: []AssertionBlock{
			{ForEach: &ForEachLoop{Items: []interface{}{"a", "b", "c"}, As: "x", Name: "letters",
				Assertions: LoopAssertions{Flat: []Assertion{{Path: "$.variables.x", Operator: "exists"}}}}},
			{Repeat: &RepeatLoop{Count: 3, As: "n", Name: "tries",
				Until:      []Assertion{{Path: "$.variables.n", Operator: "eq", Value: float64(5)}},
				Assertions: LoopAssertions{Flat: []Assertion{{Path: "$.variables.n", Operator: "exists"}}}}},
			{Assertions: []Assertion{
				{Path: "$.variables.letters.iterations", Operator: "eq", Value: float64(3)},
				{Path: "$.variables.letters.completed", Operator: "eq", Value: true},
				{Path: "$.variables.tries.iterations", Operator: "eq", Value: float64(3)},
				{Path: "$.variables.tries.completed", Operator: "eq", Value: false},
			}},
		},
	}
	exec := StepExecution{
		StartTime: now.Add(-200 * time.Millisecond).Format(time.RFC3339Nano),
		EndTime:   now.Add(200 * time.Millisecond).Format(time.RFC3339Nano),
	}
	results, passed := sv.validateStep(step, step.Action, exec, nil)
	for _, r := range results {
		if !r.Passed {
			t.Errorf("path=%v expected=%v actual=%v err=%s", r.Path, r.Expected, r.Actual, r.Error)
		}
	}
	if !passed {
		t.Error("want the step to pass")
	}
}
