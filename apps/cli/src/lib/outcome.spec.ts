import { INVALID_STATUS, outcomeLabel, outcomeOf, runPassed } from './outcome';

const passed = { status: 'STOPPED', testStatus: 'PASSED' };
const invalid = { status: INVALID_STATUS };

describe('runPassed', () => {
  it('is false when the run had no definitions', () => {
    expect(runPassed('COMPLETED', [])).toBe(false);
  });

  it('is true when every definition passed', () => {
    expect(runPassed('COMPLETED', [passed, passed])).toBe(true);
  });

  it('is false when a definition failed validation', () => {
    expect(runPassed('COMPLETED', [passed, invalid])).toBe(false);
  });

  it.each([
    ['failed', 'COMPLETED', { status: 'STOPPED', testStatus: 'FAILED' }],
    ['cancelled', 'CANCELLED', { status: 'STOPPED', testStatus: null }],
    ['not run', 'COMPLETED', { status: 'STOPPED', testStatus: null }],
    ['still running', 'RUNNING', { status: 'RUNNING', testStatus: null }],
  ])('is false when one definition %s', (_, runStatus, other) => {
    expect(runPassed(runStatus, [passed, other])).toBe(false);
  });
});

describe('outcomeOf / outcomeLabel', () => {
  it('marks a definition that failed validation INVALID, whatever the run did', () => {
    expect(outcomeOf('RUNNING', invalid)).toBe('invalid');
    expect(outcomeLabel('COMPLETED', invalid)).toBe('INVALID');
  });

  it('shows the phase while a definition is running', () => {
    const deploying = { status: 'DEPLOYING', testStatus: null };
    expect(outcomeOf('RUNNING', deploying)).toBe('running');
    expect(outcomeLabel('RUNNING', deploying)).toBe('DEPLOYING');
  });

  it('labels finished outcomes', () => {
    expect(outcomeLabel('COMPLETED', passed)).toBe('PASSED');
    expect(
      outcomeLabel('COMPLETED', { status: 'STOPPED', testStatus: null }),
    ).toBe('NOT RUN');
  });
});
