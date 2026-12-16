package main

import (
	"context"
	"fmt"
	"log"
	"time"
)

// ExecuteTests executes all test steps according to the test config.
// Returns step executions with timing information.
func (e *TestExecutor) ExecuteTests(ctx context.Context, testConfig *TestConfig) ([]StepExecution, error) {
	log.Printf("Starting test execution for testRunId: %s", testConfig.TestRunID)
	e.testExecutionLogger.LogEvent("TEST_EXECUTION_STARTED", "Starting test execution", nil, nil)
	e.continuedFailures = nil

	steps := e.flattenSteps(testConfig)
	log.Printf("Executing %d total step(s)", len(steps))

	if len(steps) == 0 {
		log.Printf("No test steps configured — nothing to run")
		e.testExecutionLogger.LogEvent("TEST_EXECUTION_COMPLETED", "No tests configured for this namespace", nil, nil)
		return nil, nil
	}

	var stepExecutions []StepExecution
	lastTestIndex := -1

	// Group steps by test index so we can iterate test-level loops.
	type testGroup struct {
		testIndex int
		testDef   TestDefinition
		steps     []flatStep
	}
	var groups []testGroup
	for _, fs := range steps {
		if len(groups) == 0 || groups[len(groups)-1].testIndex != fs.testIndex {
			groups = append(groups, testGroup{
				testIndex: fs.testIndex,
				testDef:   testConfig.Tests[fs.testIndex],
				steps:     nil,
			})
		}
		groups[len(groups)-1].steps = append(groups[len(groups)-1].steps, fs)
	}

	// seedVariables starts a test with only the definition's and the test's variables
	seedVariables := func(tg testGroup) {
		e.varCtx.Reset()
		if e.stepValidator != nil {
			e.stepValidator.ResetStepTime()
		}
		for name, value := range testConfig.Variables {
			e.varCtx.Set(name, value)
		}
		for name, value := range tg.testDef.Variables {
			e.varCtx.Set(name, value)
		}
	}

	for _, tg := range groups {
		testDef := tg.testDef
		hasLoop := testDef.ForEach != nil || testDef.For != nil || testDef.Repeat != nil
		if hasLoop {
			seedVariables(tg) // the loop's items may use them
		}

		plan, err := buildIterationPlan(testDef.ForEach, testDef.For, testDef.Repeat, e.varCtx)
		if err != nil {
			return stepExecutions, err
		}

		if !hasLoop {
			plan.Iterations = []Iteration{{Label: "", SetupFn: func() {}}}
		}

		_, loopErr := runLoop(ctx, plan, e.varCtx, func(iterIdx int, iter Iteration) (map[string]interface{}, error) {
			if tg.testIndex != lastTestIndex || hasLoop {
				if !hasLoop || iterIdx == 0 {
					lastTestIndex = tg.testIndex
				}
				seedVariables(tg)
				iter.SetupFn()
			}

			for i, fs := range tg.steps {
				if len(stepExecutions) > 0 {
					if fs.step.Action.Type != "wait" {
						const DEFAULT_WAIT_MS = 100
						time.Sleep(DEFAULT_WAIT_MS * time.Millisecond)
					}
				}

				fsWithLabel := fs
				fsWithLabel.loopLabel = iter.Label
				if i+1 < len(tg.steps) && tg.steps[i+1].step.Action.Type == "wait" {
					fsWithLabel.nextIsWait = true
				}

				stepExec, err := e.executeStepAt(ctx, fsWithLabel)
				stepExecutions = append(stepExecutions, stepExec)
				if err != nil {
					return nil, fmt.Errorf("%s failed: %w", fsWithLabel.label(), err)
				}
			}

			return e.lastStepResponse, nil
		})

		if loopErr != nil {
			return stepExecutions, loopErr
		}
	}

	log.Printf("Test execution complete")
	e.testExecutionLogger.LogEvent("TEST_EXECUTION_COMPLETED", "All tests completed", nil, nil)
	return stepExecutions, nil
}
