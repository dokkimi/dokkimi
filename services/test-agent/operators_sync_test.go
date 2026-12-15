package main

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// validatorList reads `export const <name> = [...]` from the definition
// validator's constants.ts, so the test fails if the validator accepts an
// operator the test-agent doesn't implement.
func validatorList(t *testing.T, name string) []string {
	t.Helper()
	src, err := os.ReadFile("../../shared/definition-validator/constants.ts")
	if err != nil {
		t.Fatalf("reading the validator's constants: %v", err)
	}
	m := regexp.MustCompile(`export const ` + name + ` = \[([^\]]*)\]`).FindSubmatch(src)
	if m == nil {
		t.Fatalf("%s not found in constants.ts; update this test if it moved", name)
	}
	var ops []string
	for _, q := range regexp.MustCompile(`'([^']+)'`).FindAllSubmatch(m[1], -1) {
		ops = append(ops, string(q[1]))
	}
	if len(ops) == 0 {
		t.Fatalf("%s has no operators; the parsing is out of date", name)
	}
	return ops
}

func TestValidatorAssertionOperatorsAreImplemented(t *testing.T) {
	doc := map[string]interface{}{"response": map[string]interface{}{"body": "Alice"}}
	for _, op := range validatorList(t, "VALID_ASSERTION_OPERATORS") {
		t.Run(op, func(t *testing.T) {
			var expected interface{} = "Alice"
			if op == "in" || op == "notIn" {
				expected = []interface{}{"Alice"}
			}
			r := ValidateAssertion(Assertion{Path: "$.response.body", Operator: op, Value: expected}, doc)
			if strings.Contains(r.Error, "Unknown operator") {
				t.Errorf("the validator accepts %q but the test-agent doesn't implement it: %s", op, r.Error)
			}
		})
	}
}

func TestValidatorCountOperatorsAreImplemented(t *testing.T) {
	for _, op := range validatorList(t, "VALID_COUNT_OPERATORS") {
		t.Run(op, func(t *testing.T) {
			r := ValidateCount(1, CountAssertion{Operator: op, Value: 1})
			if strings.Contains(r.Error, "Unknown operator") {
				t.Errorf("the validator accepts count %q but the test-agent doesn't implement it: %s", op, r.Error)
			}
		})
	}
}
