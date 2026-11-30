import {
  definitionSteps,
  stepBodies,
  usesBrowser,
  uiSubSteps,
} from './definition-walk';

const http = { type: 'httpRequest', method: 'GET', url: 'api/x' };
const ui = { type: 'ui', target: 'app', steps: [] };

describe('definitionSteps', () => {
  it('numbers steps across tests as the test agent does', () => {
    const tests = [
      { name: 'a', steps: [{ action: http }, { action: http }] },
      { name: 'b' },
      { name: 'c', steps: [{ action: http }] },
    ];
    expect(
      definitionSteps(tests).map(({ index, testIndex, path }) => ({
        index,
        testIndex,
        path,
      })),
    ).toEqual([
      { index: 0, testIndex: 0, path: 'tests[0].steps[0]' },
      { index: 1, testIndex: 0, path: 'tests[0].steps[1]' },
      { index: 2, testIndex: 2, path: 'tests[2].steps[0]' },
    ]);
  });

  it("takes a looped test's steps from inside its loop", () => {
    const tests = [
      { name: 'a', steps: [{ action: http }] },
      { name: 'b', repeat: { count: 2, as: 'n', steps: [{ action: ui }] } },
    ];
    expect(
      definitionSteps(tests).map(({ index, path }) => ({ index, path })),
    ).toEqual([
      { index: 0, path: 'tests[0].steps[0]' },
      { index: 1, path: 'tests[1].repeat.steps[0]' },
    ]);
    expect(usesBrowser(tests)).toBe(true);
  });

  it('returns nothing for tests that are not a list', () => {
    expect(definitionSteps(undefined)).toEqual([]);
  });
});

describe('stepBodies', () => {
  it('includes the bodies of nested loops', () => {
    const inner = { items: [1], as: 'j', action: ui };
    const outer = { items: [1], as: 'i', forEach: inner };
    const step = { repeat: outer };
    expect(stepBodies(step)).toEqual([
      { body: step, path: '' },
      { body: outer, path: '.repeat' },
      { body: inner, path: '.repeat.forEach' },
    ]);
  });
});

describe('usesBrowser', () => {
  it('is false without a UI action', () => {
    expect(usesBrowser([{ steps: [{ action: http }] }])).toBe(false);
  });

  it("finds a UI action in a step's loop", () => {
    expect(
      usesBrowser([
        {
          steps: [
            { action: http },
            { forEach: { items: [1], as: 'i', action: ui } },
          ],
        },
      ]),
    ).toBe(true);
  });
});

describe('uiSubSteps', () => {
  it('includes the sub-steps of loop groups, with their paths', () => {
    const action = {
      ...ui,
      steps: [
        { visit: '/' },
        {
          for: {
            from: 1,
            to: 2,
            as: 'i',
            steps: [
              { click: '#a' },
              { repeat: { count: 2, as: 'k', steps: [{ screenshot: 's' }] } },
            ],
          },
        },
      ],
    };
    expect(uiSubSteps(action)).toEqual([
      { sub: { visit: '/' }, path: '.steps[0]' },
      { sub: { click: '#a' }, path: '.steps[1].for.steps[0]' },
      {
        sub: { screenshot: 's' },
        path: '.steps[1].for.steps[1].repeat.steps[0]',
      },
    ]);
  });
});
