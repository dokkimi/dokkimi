import * as path from 'path';
import {
  VALID_HTTP_METHODS,
  VALID_TEST_KEYS,
  VALID_STEP_KEYS,
  VALID_ACTION_KEYS,
} from './constants';
import { parseDefinitionFile } from './parse';
import { definitionSteps, stepBodies, uiSubSteps } from './definition-walk';
import {
  ValidationResult,
  FileSystem,
  err,
  warn,
  checkUnknownKeys,
  checkFieldTypes,
  MAX_REF_DEPTH,
} from './validate-helpers';
import {
  validateAssertionBlock,
  validateExtractRules,
} from './validate-assertions';
import { validateUiAction } from './validate-ui-action';
import { validateLoopModifiers } from './validate-loops';

// ---------------------------------------------------------------------------
// Variable $ref resolution
// ---------------------------------------------------------------------------

export function resolveVariablesRef(
  variables: Record<string, unknown>,
  sourceFilePath: string,
  r: ValidationResult,
  fs: FileSystem,
  _visited?: Set<string>,
): Record<string, unknown> | null {
  const visited = _visited ?? new Set([path.resolve(sourceFilePath)]);

  if (visited.size > MAX_REF_DEPTH) {
    err(
      r,
      `variables.$ref: $ref chain exceeds maximum depth of ${MAX_REF_DEPTH}`,
    );
    return null;
  }

  const { $ref: refValue, ...inlineKeys } = variables;

  // If no $ref, just pass through (will be validated by caller)
  if (refValue === undefined) {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(inlineKeys)) {
      result[key] = value;
    }
    return result;
  }

  // Normalize $ref to array
  let refs: string[];
  if (typeof refValue === 'string') {
    refs = [refValue];
  } else if (Array.isArray(refValue)) {
    refs = refValue as string[];
  } else {
    err(r, 'variables.$ref must be a string or array of strings');
    return null;
  }

  // Resolve and merge left-to-right
  const merged: Record<string, unknown> = {};
  let hasError = false;

  for (const ref of refs) {
    if (typeof ref !== 'string') {
      err(r, 'variables.$ref array entries must be strings');
      hasError = true;
      continue;
    }
    const refPath = path.resolve(path.dirname(sourceFilePath), ref);
    if (visited.has(refPath)) {
      err(
        r,
        `variables.$ref: circular $ref detected — "${ref}" already in resolution chain`,
      );
      hasError = true;
      continue;
    }
    if (!fs.existsSync(refPath)) {
      err(r, `variables.$ref "${ref}" not found (resolved to ${refPath})`);
      hasError = true;
      continue;
    }
    try {
      const parsed = parseDefinitionFile(refPath, fs.readFileSync(refPath));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        err(r, `variables.$ref "${ref}" must be a plain object`);
        hasError = true;
        continue;
      }
      const obj = parsed as Record<string, unknown>;

      // Recursively resolve if this file also has $ref
      if (obj.$ref !== undefined) {
        const innerVisited = new Set(visited);
        innerVisited.add(refPath);
        const innerResolved = resolveVariablesRef(
          obj,
          refPath,
          r,
          fs,
          innerVisited,
        );
        if (!innerResolved) {
          hasError = true;
          continue;
        }
        Object.assign(merged, innerResolved);
        continue;
      }

      for (const [key, value] of Object.entries(obj)) {
        if (!/^\w+$/.test(key)) {
          err(
            r,
            `variables.$ref "${ref}": key "${key}" must be alphanumeric (letters, digits, underscores)`,
          );
          hasError = true;
          continue;
        }
        merged[key] = value;
      }
    } catch {
      err(r, `variables.$ref "${ref}" could not be parsed`);
      hasError = true;
    }
  }

  if (hasError) {
    return null;
  }

  // Inline keys override refs
  for (const [key, value] of Object.entries(inlineKeys)) {
    merged[key] = value;
  }

  return merged;
}

// ---------------------------------------------------------------------------
// Variables field validation
// ---------------------------------------------------------------------------

export function validateVariablesField(
  variables: unknown,
  ctx: string,
  sourceFilePath: string,
  r: ValidationResult,
  fs: FileSystem,
): void {
  if (variables === undefined) {
    return;
  }

  if (!variables || typeof variables !== 'object' || Array.isArray(variables)) {
    err(r, `${ctx}: "variables" must be a plain object`);
    return;
  }

  const vars = variables as Record<string, unknown>;
  const resolved = resolveVariablesRef(vars, sourceFilePath, r, fs);
  if (!resolved) {
    return;
  }

  for (const [key, value] of Object.entries(resolved)) {
    if (!/^\w+$/.test(key)) {
      err(
        r,
        `${ctx}.variables: key "${key}" must be alphanumeric (letters, digits, underscores)`,
      );
    }
    if (value === undefined) {
      err(r, `${ctx}.variables: value for "${key}" must not be undefined`);
    }
  }
}

// ---------------------------------------------------------------------------
// Step validation
// ---------------------------------------------------------------------------

/** What a step's loop body can hold: it is validated as a step */
const STEP_BODY_KEYS = new Set([
  'action',
  'assertions',
  'extract',
  'forEach',
  'for',
  'repeat',
]);

export function validateStep(
  step: Record<string, unknown>,
  ctx: string,
  r: ValidationResult,
): void {
  if (!step || typeof step !== 'object') {
    err(r, `${ctx}: must be an object`);
    return;
  }

  checkUnknownKeys(step, VALID_STEP_KEYS, ctx, r);
  checkFieldTypes(
    step,
    {
      name: 'string',
      description: 'string',
      stopOnFailure: 'boolean',
      extract: 'object',
    },
    ctx,
    r,
  );

  // A looped step's action goes inside its loop, with the checks to run on
  // every iteration. Its assertions and extract next to the loop run once
  // after it. The loop's body is validated as a step, so a loop in it is a
  // step loop with its own action.
  const loopKey = validateLoopModifiers(step, ctx, r, { level: 'step' });
  if (loopKey) {
    if (step.action !== undefined) {
      err(
        r,
        `${ctx}: put "action" inside "${loopKey}", not next to it — what is next to a loop runs once after it`,
      );
    }
    const loop = step[loopKey];
    if (loop && typeof loop === 'object' && !Array.isArray(loop)) {
      const body = Object.fromEntries(
        Object.entries(loop).filter(([k]) => STEP_BODY_KEYS.has(k)),
      );
      validateStep(body, `${ctx}.${loopKey}`, r);
    }
  } else if (!step.action || typeof step.action !== 'object') {
    err(r, `${ctx}: missing "action" object`);
  }

  if (!step.action || typeof step.action !== 'object' || loopKey) {
    validateStepChecks(step, ctx, r);
    return;
  }

  // A loop goes on the step, with the action inside it
  for (const k of ['forEach', 'for', 'repeat']) {
    if ((step.action as Record<string, unknown>)[k] !== undefined) {
      err(
        r,
        `${ctx}.action: "${k}" can't go on an action — put it on the step, with the action inside: { "${k}": { ..., "action": { ... } } }`,
      );
    }
  }
  const action = Object.fromEntries(
    Object.entries(step.action as Record<string, unknown>).filter(
      ([k]) => !['forEach', 'for', 'repeat'].includes(k),
    ),
  );
  if (action.type === 'httpRequest') {
    checkUnknownKeys(action, VALID_ACTION_KEYS.httpRequest, `${ctx}.action`, r);
    if (
      !action.method ||
      !VALID_HTTP_METHODS.includes(
        action.method as (typeof VALID_HTTP_METHODS)[number],
      )
    ) {
      err(r, `${ctx}.action: httpRequest requires valid "method"`);
    }
    if (typeof action.url !== 'string') {
      err(r, `${ctx}.action: httpRequest requires "url"`);
    } else if (/^[^/]+:\d+/.test(action.url)) {
      warn(
        r,
        `${ctx}.action: url "${action.url}" contains a port — ports are not needed and are likely to cause test failures`,
      );
    }
    if (action.body !== undefined && action.formData !== undefined) {
      err(
        r,
        `${ctx}.action: httpRequest cannot have both "body" and "formData" — use one or the other`,
      );
    }
    if (
      action.formData !== undefined &&
      (!action.formData ||
        typeof action.formData !== 'object' ||
        Array.isArray(action.formData))
    ) {
      err(r, `${ctx}.action: "formData" must be an object`);
    }
    if (
      action.queryParams !== undefined &&
      (!action.queryParams ||
        typeof action.queryParams !== 'object' ||
        Array.isArray(action.queryParams))
    ) {
      err(r, `${ctx}.action: "queryParams" must be an object`);
    }
    if (
      action.timeout !== undefined &&
      (typeof action.timeout !== 'number' ||
        !Number.isInteger(action.timeout) ||
        action.timeout <= 0)
    ) {
      err(r, `${ctx}.action: "timeout" must be a positive integer (ms)`);
    }
    checkFieldTypes(action, { headers: 'object' }, `${ctx}.action`, r);
    if (
      action.headers &&
      typeof action.headers === 'object' &&
      !Array.isArray(action.headers)
    ) {
      for (const [h, v] of Object.entries(action.headers)) {
        if (typeof v !== 'string') {
          err(
            r,
            `${ctx}.action.headers: "${h}" must be a string — quote it: "${String(v)}"`,
          );
        }
      }
    }
  } else if (action.type === 'dbQuery') {
    checkUnknownKeys(action, VALID_ACTION_KEYS.dbQuery, `${ctx}.action`, r);
    if (typeof action.database !== 'string') {
      err(
        r,
        `${ctx}.action: dbQuery requires "database" (database service name)`,
      );
    }
    if (typeof action.query !== 'string') {
      err(r, `${ctx}.action: dbQuery requires "query" (string)`);
    }
    checkFieldTypes(
      action,
      { params: 'object', timeout: 'integer' },
      `${ctx}.action`,
      r,
    );
  } else if (action.type === 'wait') {
    checkUnknownKeys(action, VALID_ACTION_KEYS.wait, `${ctx}.action`, r);
    if (
      typeof action.durationMs !== 'number' ||
      !Number.isInteger(action.durationMs) ||
      action.durationMs <= 0
    ) {
      err(r, `${ctx}.action: wait requires positive integer "durationMs"`);
    }
  } else if (action.type === 'ui') {
    checkUnknownKeys(action, VALID_ACTION_KEYS.ui, `${ctx}.action`, r);
    validateUiAction(action, `${ctx}.action`, r);
  } else if (action.type === 'parallel') {
    checkUnknownKeys(action, VALID_ACTION_KEYS.parallel, `${ctx}.action`, r);
    if (!Array.isArray(action.actions)) {
      err(r, `${ctx}.action: parallel requires "actions" array`);
    } else {
      // Validate each sub-action as if it were a step's action
      for (let ai = 0; ai < action.actions.length; ai++) {
        const subAction = action.actions[ai] as Record<string, unknown>;
        validateStep(
          { action: subAction } as Record<string, unknown>,
          `${ctx}.action.actions[${ai}]`,
          r,
        );
        // The test agent runs each sub-action once
        for (const loop of ['forEach', 'for', 'repeat']) {
          if (subAction && typeof subAction === 'object' && loop in subAction) {
            err(
              r,
              `${ctx}.action.actions[${ai}]: "${loop}" can't be used inside parallel — loop the step instead`,
            );
          }
        }
      }
      // The test agent runs only httpRequest and dbQuery inside parallel
      for (let ai = 0; ai < action.actions.length; ai++) {
        const subType = (action.actions[ai] as Record<string, unknown>)?.type;
        if (subType === 'wait' || subType === 'ui') {
          err(
            r,
            `${ctx}.action.actions[${ai}]: "${subType}" can't run inside parallel — put it in its own step`,
          );
        }
      }
    }
  } else if (action.type) {
    err(
      r,
      `${ctx}.action: unknown action type "${action.type}" — expected httpRequest, dbQuery, wait, ui or parallel`,
    );
  } else {
    err(r, `${ctx}.action: missing "type"`);
  }

  if (action.type === 'parallel') {
    if (step.extract !== undefined) {
      warn(
        r,
        `${ctx}: "extract" on a parallel step will always receive an empty response — parallel actions do not produce an extraction document`,
      );
    }
    if (
      Array.isArray(step.assertions) &&
      step.assertions.some(
        (b: unknown) =>
          typeof b === 'object' &&
          b !== null &&
          !('match' in (b as Record<string, unknown>)),
      )
    ) {
      warn(
        r,
        `${ctx}: self-block assertions on a parallel step will always receive an empty response — use "match" blocks to assert against individual sub-action traffic`,
      );
    }
  }

  validateStepChecks(step, ctx, r);
}

/** A step's extract and assertion blocks */
function validateStepChecks(
  step: Record<string, unknown>,
  ctx: string,
  r: ValidationResult,
): void {
  if (step.extract !== undefined) {
    validateExtractRules(step.extract, ctx, r);
  }

  if (step.assertions !== undefined) {
    if (!Array.isArray(step.assertions)) {
      err(r, `${ctx}: "assertions" must be an array`);
    } else {
      for (let ai = 0; ai < step.assertions.length; ai++) {
        const block = step.assertions[ai] as Record<string, unknown>;
        if (!block || typeof block !== 'object' || Array.isArray(block)) {
          err(r, `${ctx}.assertions[${ai}]: must be an object`);
          continue;
        }
        validateAssertionBlock(block, `${ctx}.assertions[${ai}]`, r);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Tests validation
// ---------------------------------------------------------------------------

export function validateTests(
  tests: unknown,
  r: ValidationResult,
  filePath: string,
  fs: FileSystem,
): void {
  if (!Array.isArray(tests)) {
    err(r, '"tests" must be an array of test definitions');
    return;
  }
  if (tests.length === 0) {
    err(r, 'a definition needs at least one test');
    return;
  }

  for (let ti = 0; ti < tests.length; ti++) {
    const test = tests[ti] as Record<string, unknown>;
    const ctx = `tests[${ti}]`;

    if (!test || typeof test !== 'object') {
      err(r, `${ctx}: must be an object`);
      continue;
    }

    if (typeof test.name !== 'string' || test.name.length === 0) {
      err(r, `${ctx}: missing or empty "name"`);
    }
    checkFieldTypes(
      test,
      { description: 'string', stopOnFailure: 'boolean' },
      ctx,
      r,
    );

    const { timeoutSeconds, ...knownTestKeys } = test;
    if (timeoutSeconds !== undefined) {
      err(
        r,
        `${ctx}: "timeoutSeconds" is not supported on a test — use config.timeoutSeconds for the run`,
      );
    }
    checkUnknownKeys(knownTestKeys, VALID_TEST_KEYS, ctx, r);

    validateVariablesField(test.variables, ctx, filePath, r, fs);

    // A looped test's steps go inside its loop
    const loopKey = validateLoopModifiers(test, ctx, r, { level: 'test' });
    const loop = loopKey ? test[loopKey] : undefined;
    if (loopKey && test.steps !== undefined) {
      err(r, `${ctx}: put "steps" inside "${loopKey}", not next to it`);
    }
    const body =
      loop && typeof loop === 'object' && !Array.isArray(loop)
        ? (loop as Record<string, unknown>)
        : test;
    const stepsCtx = body === test ? ctx : `${ctx}.${loopKey}`;

    if (body.steps === undefined) {
      if (!(loopKey && test.steps !== undefined)) {
        err(r, `${stepsCtx}: a test needs "steps"`);
      }
    } else if (!Array.isArray(body.steps)) {
      err(r, `${stepsCtx}: "steps" must be an array`);
    } else if (body.steps.length === 0) {
      err(r, `${stepsCtx}: a test needs at least one step`);
    } else {
      for (let si = 0; si < body.steps.length; si++) {
        validateStep(
          body.steps[si] as Record<string, unknown>,
          `${stepsCtx}.steps[${si}]`,
          r,
        );
      }

      // Warn if test-level repeat has until but the last step is a wait action,
      // since until evaluates against the last step's response (which is nil for wait).
      if (
        loopKey === 'repeat' &&
        (loop as Record<string, unknown>).until !== undefined
      ) {
        const lastStep = body.steps[body.steps.length - 1] as Record<
          string,
          unknown
        >;
        const action = lastStep?.action as Record<string, unknown> | undefined;
        if (action?.type === 'wait') {
          warn(
            r,
            `${ctx}: test-level "repeat.until" evaluates against the last step's response, but the last step is a "wait" action (which produces no response) — the until condition will never match a $.response.* path`,
          );
        }
      }
    }
  }

  validateScreenshotNameUniqueness(tests, r);
}

/**
 * Screenshots are stored per definition as screenshot/<name>.png, so two
 * sharing a name would overwrite each other, and make the baseline lookup
 * ambiguous when `match` is set.
 */
function validateScreenshotNameUniqueness(
  tests: unknown,
  r: ValidationResult,
): void {
  const seen = new Map<string, string>();
  for (const { step, path: stepPath } of definitionSteps(tests)) {
    for (const { body, path: bodyPath } of stepBodies(step)) {
      const action = body.action as Record<string, unknown> | undefined;
      if (action?.type !== 'ui') {
        continue;
      }
      for (const { sub, path: subPath } of uiSubSteps(action)) {
        const name = extractScreenshotName(sub);
        if (!name) {
          continue;
        }
        const here = `${stepPath}${bodyPath}.action${subPath}`;
        const prior = seen.get(name);
        if (prior) {
          err(
            r,
            `${here}: duplicate screenshot name "${name}" — also used at ${prior}. Each screenshot name must be unique within a definition (screenshots are stored as screenshot/<name>.png and would overwrite each other).`,
          );
        } else {
          seen.set(name, here);
        }
      }
    }
  }
}

/** Returns the screenshot's logical name in either wire form, or null. */
function extractScreenshotName(sub: Record<string, unknown>): string | null {
  if (typeof sub.screenshot === 'string' && sub.screenshot.length > 0) {
    return sub.screenshot;
  }
  if (
    sub.screenshot &&
    typeof sub.screenshot === 'object' &&
    !Array.isArray(sub.screenshot)
  ) {
    const obj = sub.screenshot as { name?: unknown };
    if (typeof obj.name === 'string' && obj.name.length > 0) {
      return obj.name;
    }
  }
  return null;
}
