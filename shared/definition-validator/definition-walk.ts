/**
 * Where a definition's steps and actions are. Control Tower, the CLI and the
 * validator find them here, so a step or action inside a loop is never missed.
 */

type Obj = Record<string, unknown>;

export const LOOP_KEYS = ['forEach', 'for', 'repeat'] as const;

function isObject(v: unknown): v is Obj {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** One step of a definition */
export interface DefinitionStep {
  step: Obj;
  /** Numbered as the test agent numbers it: across all of the definition's tests, shared by a looped step's iterations */
  index: number;
  testIndex: number;
  /** Where it is, such as `tests[0].steps[2]` */
  path: string;
}

/** Every step of the given tests, in run order */
export function definitionSteps(tests: unknown): DefinitionStep[] {
  const out: DefinitionStep[] = [];
  if (!Array.isArray(tests)) {
    return out;
  }
  let index = 0;
  tests.forEach((test, testIndex) => {
    // A looped test's steps are inside its loop
    const loopKey = isObject(test)
      ? LOOP_KEYS.find((key) => isObject(test[key]))
      : undefined;
    const body = loopKey ? (test as Obj)[loopKey] : test;
    const steps = isObject(body) && Array.isArray(body.steps) ? body.steps : [];
    const prefix = `tests[${testIndex}]${loopKey ? `.${loopKey}` : ''}`;
    steps.forEach((step: unknown, si: number) => {
      if (isObject(step)) {
        out.push({ step, index, testIndex, path: `${prefix}.steps[${si}]` });
      }
      index++;
    });
  });
  return out;
}

/**
 * The parts of a step that can hold an action, assertions and extract: the
 * step itself and the body of each loop on it, nested loops included. `path`
 * is relative to the step, such as `` or `.forEach`.
 */
export function stepBodies(step: Obj): { body: Obj; path: string }[] {
  const out = [{ body: step, path: '' }];
  for (const key of LOOP_KEYS) {
    const loop = step[key];
    if (isObject(loop)) {
      for (const inner of stepBodies(loop)) {
        out.push({ body: inner.body, path: `.${key}${inner.path}` });
      }
    }
  }
  return out;
}

/** Every action of the given tests: each step's, and those in its loops */
export function definitionActions(tests: unknown): Obj[] {
  return definitionSteps(tests)
    .flatMap(({ step }) => stepBodies(step))
    .map(({ body }) => body.action)
    .filter(isObject);
}

/** Whether the given tests run a UI action, so the run needs a browser */
export function usesBrowser(tests: unknown): boolean {
  return definitionActions(tests).some((action) => action.type === 'ui');
}

/**
 * A UI action's sub-steps, those in its loop groups included. `path` is
 * relative to the action, such as `.steps[2]` or `.steps[2].steps[0]`.
 */
export function uiSubSteps(action: Obj): { sub: Obj; path: string }[] {
  const out: { sub: Obj; path: string }[] = [];
  const walk = (steps: unknown, prefix: string) => {
    if (!Array.isArray(steps)) {
      return;
    }
    steps.forEach((sub: unknown, i: number) => {
      if (!isObject(sub)) {
        return;
      }
      const path = `${prefix}.steps[${i}]`;
      // A loop group repeats the sub-steps inside its loop
      const loopKey = LOOP_KEYS.find((key) => sub[key] !== undefined);
      if (loopKey) {
        const loop = sub[loopKey];
        if (isObject(loop)) {
          walk(loop.steps, `${path}.${loopKey}`);
        }
      } else {
        out.push({ sub, path });
      }
    });
  };
  walk(action.steps, '');
  return out;
}
