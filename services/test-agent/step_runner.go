package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"time"
)

// executeStepAt executes a single flat step, emitting STEP_STARTED/COMPLETED/FAILED logs.
// When inline validation is configured, it also waits for quiescence, validates assertions,
// and reports results after each step. Handles step-level loops.
func (e *TestExecutor) executeStepAt(ctx context.Context, fs flatStep) (StepExecution, error) {
	body := stepBodyOf(fs.step)
	if !body.hasLoop() {
		return e.executeStepOnce(ctx, fs)
	}

	si := fs.globalIndex
	label := fs.label()
	log.Printf("Executing %s (looped)", label)
	e.testExecutionLogger.LogEvent("STEP_STARTED",
		fmt.Sprintf("%s started (loop)", label), &si, nil)

	stepExec := StepExecution{
		StepIndex: si,
		StartTime: time.Now().Format(time.RFC3339Nano),
	}
	var failures []string // iterations and checks that failed without stopping the step
	_, _, err := e.runStepLoop(ctx, fs, body, fs.loopLabel, false, false, &failures)
	stepExec.EndTime = time.Now().Format(time.RFC3339Nano)
	if err != nil {
		return stepExec, err
	}
	if len(failures) > 0 {
		e.continuedFailures = append(e.continuedFailures, failures...)
		e.testExecutionLogger.LogEvent("STEP_FAILED",
			fmt.Sprintf("%s loop completed, %d failed", label, len(failures)), &si, nil)
		return stepExec, nil
	}
	e.testExecutionLogger.LogEvent("STEP_COMPLETED",
		fmt.Sprintf("%s loop completed", label), &si, nil)
	return stepExec, nil
}

// stepBody is what a step, or the body of a loop on it, holds: an action, or
// a loop, and the checks to run after it
type stepBody struct {
	action     *StepAction
	assertions []AssertionBlock
	extract    map[string]ExtractRule
	forEach    *ForEachLoop
	forLoop    *ForLoop
	repeat     *RepeatLoop
}

func (b stepBody) hasLoop() bool {
	return b.forEach != nil || b.forLoop != nil || b.repeat != nil
}

func stepBodyOf(step TestStep) stepBody {
	b := stepBody{assertions: step.Assertions, extract: step.Extract,
		forEach: step.ForEach, forLoop: step.For, repeat: step.Repeat}
	if step.Action.Type != "" {
		b.action = &step.Action
	}
	return b
}

// loopBodyOf is the body inside a step's loop
func loopBodyOf(b stepBody) stepBody {
	switch {
	case b.forEach != nil:
		l := b.forEach
		return stepBody{l.Action, l.Assertions.Blocks, l.Extract, l.ForEach, l.For, l.Repeat}
	case b.forLoop != nil:
		l := b.forLoop
		return stepBody{l.Action, l.Assertions.Blocks, l.Extract, l.ForEach, l.For, l.Repeat}
	}
	l := b.repeat
	return stepBody{l.Action, l.Assertions.Blocks, l.Extract, l.ForEach, l.For, l.Repeat}
}

// runStepLoop runs the loop in b, then b's checks once after it, against the
// last response and everything the loop sent. Its body holds an action, run
// and checked on every iteration, or a loop of its own. keepLogs and
// outcomeChecked say whether a check after an enclosing loop will read the
// logs, or whether a query failed. Returns the last response and action.
func (e *TestExecutor) runStepLoop(ctx context.Context, fs flatStep, b stepBody, labelPrefix string,
	keepLogs, outcomeChecked bool, failures *[]string) (map[string]interface{}, StepAction, error) {
	si := fs.globalIndex
	loopStart := time.Now().Format(time.RFC3339Nano)
	checksAfter := len(b.assertions) > 0 || len(b.extract) > 0
	outerKeepsLogs := keepLogs
	keepLogs = keepLogs || checksAfter
	outcomeChecked = outcomeChecked || assertsOnQueryOutcome(TestStep{Assertions: b.assertions})

	plan, err := buildIterationPlan(b.forEach, b.forLoop, b.repeat, e.varCtx)
	if err != nil {
		return nil, StepAction{}, err
	}
	inner := loopBodyOf(b)
	hasUntil := b.repeat != nil && len(b.repeat.Until) > 0
	stopOnFailure := fs.step.StopOnFailure == nil || *fs.step.StopOnFailure

	var lastResp map[string]interface{}
	var lastAction StepAction
	var lastErr error // of the last iteration, if it failed while polling with until
	_, loopErr := runLoop(ctx, plan, e.varCtx, func(iterIdx int, iter Iteration) (map[string]interface{}, error) {
		iter.SetupFn()
		iterFS := fs
		iterFS.loopLabel = labelPrefix + iter.Label
		log.Printf("Step loop iteration %d: %s", iterIdx, iterFS.label())

		if inner.hasLoop() {
			resp, action, err := e.runStepLoop(ctx, iterFS, inner, iterFS.loopLabel, keepLogs, outcomeChecked, failures)
			lastAction = action
			if err != nil {
				return nil, err
			}
			lastResp = resp
			return resp, nil
		}

		if inner.action == nil {
			return nil, fmt.Errorf("%s: a step's loop needs an action or a loop inside it", iterFS.label())
		}
		iterStep := TestStep{
			Name:           fs.step.Name,
			StopOnFailure:  fs.step.StopOnFailure,
			Action:         *inner.action,
			Assertions:     inner.assertions,
			Extract:        inner.extract,
			outcomeChecked: outcomeChecked,
		}
		lastAction = iterStep.Action
		iterStart := time.Now().Format(time.RFC3339Nano)
		resp, err := e.executeStep(ctx, iterStep, si)
		iterEnd := time.Now().Format(time.RFC3339Nano)
		if err != nil {
			if !stopOnFailure || hasUntil {
				message := fmt.Sprintf("%s failed at iteration %d (continuing): %v", iterFS.label(), iterIdx, err)
				e.testExecutionLogger.LogEvent("STEP_WARNING", message, &si, nil)
				if hasUntil {
					lastErr = err // a later poll that succeeds clears it
				} else {
					*failures = append(*failures, message)
				}
				return nil, nil
			}
			e.testExecutionLogger.LogEvent("STEP_FAILED",
				fmt.Sprintf("%s failed at iteration %d: %v", iterFS.label(), iterIdx, err), &si, nil)
			return nil, err
		}
		lastErr = nil
		lastResp = resp
		iterExec := StepExecution{StepIndex: si, StartTime: iterStart, EndTime: iterEnd}
		return resp, e.checkStep(iterStep, iterExec, resp, iterFS.label(), keepLogs, failures)
	})
	if loopErr != nil {
		return nil, lastAction, loopErr
	}
	// Polling with until ended on a failed poll
	if lastErr != nil {
		message := fmt.Sprintf("%s failed at its last iteration: %v", fs.label(), lastErr)
		if stopOnFailure {
			e.testExecutionLogger.LogEvent("STEP_FAILED", message, &si, nil)
			return nil, lastAction, lastErr
		}
		*failures = append(*failures, message)
	}

	if checksAfter {
		afterStep := TestStep{
			Name:          fs.step.Name,
			StopOnFailure: fs.step.StopOnFailure,
			Action:        lastAction,
			Assertions:    b.assertions,
			Extract:       b.extract,
		}
		afterExec := StepExecution{StepIndex: si, StartTime: loopStart, EndTime: time.Now().Format(time.RFC3339Nano)}
		// An enclosing loop's checks still need the logs
		if err := e.checkStep(afterStep, afterExec, lastResp, fs.label(), outerKeepsLogs, failures); err != nil {
			return nil, lastAction, err
		}
	}
	return lastResp, lastAction, nil
}

// checkStep extracts and validates a step's results. A failure is an error
// when the step stops on failure, and is added to failures otherwise.
func (e *TestExecutor) checkStep(step TestStep, exec StepExecution, resp map[string]interface{},
	label string, keepLogs bool, failures *[]string) error {
	si := exec.StepIndex
	if e.stepValidator == nil {
		if resp != nil && len(step.Extract) > 0 {
			if err := e.varCtx.Extract(step.Extract, resp); err != nil {
				return fmt.Errorf("variable extraction failed: %w", err)
			}
		}
		return nil
	}
	e.stepValidator.RecordStepTime(step, exec)
	if len(step.Assertions) == 0 && len(step.Extract) == 0 {
		return nil
	}
	results, passed := e.stepValidator.ValidateStepWithRetry(step, exec, resp, keepLogs)
	if e.validationReporter != nil {
		e.validationReporter.ReportStepResultsAsync(e.instanceID, si, results, passed)
	}
	if passed {
		return nil
	}
	summary := FormatStepResult(si, label, results, passed)
	if step.StopOnFailure == nil || *step.StopOnFailure {
		e.testExecutionLogger.LogEvent("STEP_FAILED", summary, &si, nil)
		return fmt.Errorf("assertion validation failed: %s", summary)
	}
	message := fmt.Sprintf("%s (stopOnFailure=false, continuing)", summary)
	e.testExecutionLogger.LogEvent("STEP_WARNING", message, &si, nil)
	*failures = append(*failures, message)
	return nil
}

// executeStepOnce executes a single flat step without loop logic.
func (e *TestExecutor) executeStepOnce(ctx context.Context, fs flatStep) (StepExecution, error) {
	si := fs.globalIndex
	label := fs.label()
	log.Printf("Executing %s", label)
	e.testExecutionLogger.LogEvent("STEP_STARTED",
		fmt.Sprintf("%s started", label), &si, nil)

	stepExec := StepExecution{
		StepIndex: si,
		StartTime: time.Now().Format(time.RFC3339Nano),
	}

	resp, err := e.executeStep(ctx, fs.step, si)
	stepExec.EndTime = time.Now().Format(time.RFC3339Nano)

	if err != nil {
		e.testExecutionLogger.LogEvent("STEP_FAILED",
			fmt.Sprintf("%s failed: %v", label, err), &si, nil)
		return stepExec, err
	}

	// Process extraction after successful execution (legacy path — used when
	// inline validation is not configured, e.g. for extract-only steps without assertions)
	if e.stepValidator == nil && resp != nil && len(fs.step.Extract) > 0 {
		if extractErr := e.varCtx.Extract(fs.step.Extract, resp); extractErr != nil {
			e.testExecutionLogger.LogEvent("STEP_FAILED",
				fmt.Sprintf("%s extraction failed: %v", label, extractErr), &si, nil)
			return stepExec, fmt.Errorf("variable extraction failed: %w", extractErr)
		}
	}

	if e.stepValidator != nil {
		e.stepValidator.RecordStepTime(fs.step, stepExec)
	}

	// Inline validation: try immediately, retry if logs haven't arrived yet
	if e.stepValidator != nil && (len(fs.step.Assertions) > 0 || len(fs.step.Extract) > 0) {
		results, passed := e.stepValidator.ValidateStepWithRetry(fs.step, stepExec, resp, fs.nextIsWait)

		if e.validationReporter != nil {
			e.validationReporter.ReportStepResultsAsync(e.instanceID, si, results, passed)
		}

		summary := FormatStepResult(si, fs.label(), results, passed)
		if !passed {
			stopOnFailure := fs.step.StopOnFailure == nil || *fs.step.StopOnFailure
			if stopOnFailure {
				e.testExecutionLogger.LogEvent("STEP_FAILED", summary, &si, nil)
				return stepExec, fmt.Errorf("assertion validation failed: %s", summary)
			}
			message := fmt.Sprintf("%s (stopOnFailure=false, continuing)", summary)
			e.continuedFailures = append(e.continuedFailures, message)
			e.testExecutionLogger.LogEvent("STEP_FAILED", message, &si, nil)
			return stepExec, nil
		}
		log.Printf("%s", summary)
	}

	log.Printf("%s completed successfully", label)
	e.testExecutionLogger.LogEvent("STEP_COMPLETED",
		fmt.Sprintf("%s completed", label), &si, nil)
	return stepExec, nil
}

// executeStep executes a single test step based on its action type.
// Returns an extraction document for variable extraction.
func (e *TestExecutor) executeStep(ctx context.Context, step TestStep, stepIndex int) (map[string]interface{}, error) {
	// Resolve variables in step name and description
	if step.Name != "" {
		resolved, err := e.varCtx.Resolve(step.Name)
		if err != nil {
			return nil, fmt.Errorf("variable resolution failed for step name: %w", err)
		}
		step.Name = resolved
	}
	if step.Description != "" {
		resolved, err := e.varCtx.Resolve(step.Description)
		if err != nil {
			return nil, fmt.Errorf("variable resolution failed for step description: %w", err)
		}
		step.Description = resolved
	}

	resp, err := e.executeAction(ctx, step, stepIndex)
	e.lastStepResponse = resp
	return resp, err
}

// executeAction dispatches a single action execution (no loop).
func (e *TestExecutor) executeAction(ctx context.Context, step TestStep, stepIndex int) (map[string]interface{}, error) {
	resolvedAction, err := e.varCtx.ResolveAction(step.Action)
	if err != nil {
		return nil, fmt.Errorf("variable resolution failed: %w", err)
	}

	switch resolvedAction.Type {
	case "httpRequest":
		return e.executeAPIStep(ctx, resolvedAction, stepIndex)
	case "dbQuery":
		resp, err := e.executeDbQueryStep(ctx, resolvedAction, stepIndex)
		if err == nil && !step.outcomeChecked && !assertsOnQueryOutcome(step) {
			err = queryFailure(resolvedAction, resp)
		}
		return resp, err
	case "wait":
		log.Printf("Executing wait action: %d ms", resolvedAction.DurationMs)
		e.testExecutionLogger.LogEvent("WAIT_STARTED", fmt.Sprintf("Waiting %d ms", resolvedAction.DurationMs), &stepIndex, nil)
		if err := sleep(ctx, time.Duration(resolvedAction.DurationMs)*time.Millisecond); err != nil {
			return nil, fmt.Errorf("wait: %w", err)
		}
		e.testExecutionLogger.LogEvent("WAIT_COMPLETED", fmt.Sprintf("Wait completed (%d ms)", resolvedAction.DurationMs), &stepIndex, nil)
		return nil, nil
	case "ui":
		if e.uiStepExecutor == nil {
			return nil, fmt.Errorf(
				"ui action encountered but UI executor is not configured (BROWSER_URL may be unset)",
			)
		}
		return e.uiStepExecutor.Execute(ctx, step.Action, step.Name, stepIndex)
	case "parallel":
		return e.executeParallelAction(ctx, resolvedAction, step, stepIndex)
	default:
		return nil, fmt.Errorf("unsupported action type: %s", resolvedAction.Type)
	}
}

// assertsOnQueryOutcome reports whether a step checks if its query failed, in
// which case a failed query is a result like any other.
func assertsOnQueryOutcome(step TestStep) bool {
	assertions, _ := json.Marshal(step.Assertions)
	return bytes.Contains(assertions, []byte(`"$.response.success"`)) ||
		bytes.Contains(assertions, []byte(`"$.response.error"`))
}

// queryFailure returns an error if a query's result says it failed.
func queryFailure(action StepAction, resp map[string]interface{}) error {
	if success, _ := resp["success"].(bool); success {
		return nil
	}
	return fmt.Errorf("dbQuery on %s failed: %v", action.Database, resp["error"])
}

// executeParallelAction runs all sub-actions concurrently and collects results.
func (e *TestExecutor) executeParallelAction(ctx context.Context, action StepAction, step TestStep, stepIndex int) (map[string]interface{}, error) {
	if len(action.Actions) == 0 {
		return nil, nil
	}

	log.Printf("Executing parallel action with %d sub-actions", len(action.Actions))

	type result struct {
		subIndex   int
		err        error
		duration   int
		extractDoc map[string]interface{}
	}

	results := make(chan result, len(action.Actions))

	for idx, subAction := range action.Actions {
		go func(subIdx int, sa StepAction) {
			startTime := time.Now()
			var resp map[string]interface{}
			var err error

			switch sa.Type {
			case "httpRequest":
				resp, err = e.executeAPIStep(ctx, sa, stepIndex)
			case "dbQuery":
				resp, err = e.executeDbQueryStep(ctx, sa, stepIndex)
				if err == nil {
					err = queryFailure(sa, resp)
				}
			default:
				err = fmt.Errorf("unsupported action type in parallel block: %s", sa.Type)
			}

			duration := int(time.Since(startTime).Milliseconds())
			results <- result{
				subIndex:   subIdx,
				err:        err,
				duration:   duration,
				extractDoc: resp,
			}
		}(idx, subAction)
	}

	var firstError error
	allResults := make([]result, 0, len(action.Actions))
	for i := 0; i < len(action.Actions); i++ {
		res := <-results
		allResults = append(allResults, res)

		sa := action.Actions[res.subIndex]
		stepLabel := fmt.Sprintf("%s %s", sa.Method, sa.URL)
		if sa.Type == "dbQuery" {
			stepLabel = fmt.Sprintf("dbQuery %s", sa.Database)
		}
		if res.err != nil {
			if firstError == nil {
				firstError = res.err
			}
			log.Printf("Parallel sub-action %d (%s) failed: %v", res.subIndex, stepLabel, res.err)
			e.testExecutionLogger.LogRequestCompleted(stepIndex, res.subIndex, res.duration, res.err)
		} else {
			log.Printf("Parallel sub-action %d (%s) completed successfully", res.subIndex, stepLabel)
			e.testExecutionLogger.LogRequestCompleted(stepIndex, res.subIndex, res.duration, nil)
		}
	}

	return nil, firstError
}
