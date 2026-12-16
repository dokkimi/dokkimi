import * as fs from 'fs';
import * as path from 'path';
import { DOCUMENT_ROOTS } from './constants';
import {
  err,
  warn,
  checkUnknownKeys,
  validatePathFormat,
  ValidationResult,
} from './validate-helpers';

function makeResult(): ValidationResult {
  return { file: '/test.json', kind: 'definition', errors: [], warnings: [] };
}

describe('err', () => {
  it('pushes to errors array', () => {
    const r = makeResult();
    err(r, 'something broke');
    expect(r.errors).toEqual(['something broke']);
  });
});

describe('warn', () => {
  it('pushes to warnings array', () => {
    const r = makeResult();
    warn(r, 'heads up');
    expect(r.warnings).toEqual(['heads up']);
  });
});

describe('checkUnknownKeys', () => {
  it('does nothing when all keys are valid', () => {
    const r = makeResult();
    checkUnknownKeys({ a: 1, b: 2 }, new Set(['a', 'b']), 'ctx', r);
    expect(r.warnings).toHaveLength(0);
  });

  it('rejects unknown keys', () => {
    const r = makeResult();
    checkUnknownKeys({ a: 1, bogus: 2 }, new Set(['a']), 'ctx', r);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('unknown property "bogus"');
  });

  it('rejects each unknown key', () => {
    const r = makeResult();
    checkUnknownKeys({ a: 1, x: 2, y: 3 }, new Set(['a']), 'ctx', r);
    expect(r.errors).toHaveLength(2);
  });
});

describe('validatePathFormat: document roots', () => {
  const check = (path: string) => {
    const r = makeResult();
    validatePathFormat(path, 'ctx', r);
    return r.errors;
  };

  it.each([
    '$.response.status',
    '$.response.headers.content-type',
    '$.request.body.email',
    '$.responseTime',
    '$.variables.userId',
    '$.traffic',
    '$.consoleLogs[0].message',
    '$.dbLogs',
    '$.messageLogs',
    '$.timeline',
    '$.match.request.headers.x-trace-id',
    '$.lastMatch.response.status',
    '$.matches[0].response.status',
    '$.{{dynamic}}.field',
  ])('accepts %s', (path) => {
    expect(check(path)).toEqual([]);
  });

  it('rejects a root that is not in the document, suggesting $.response', () => {
    const errors = check('$.data[0].id');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('starts at "data"');
    expect(errors[0]).toContain('Did you mean "$.response.data[0].id"?');
  });

  it('suggests $.responseTime for $.duration', () => {
    expect(check('$.duration')[0]).toContain('Did you mean "$.responseTime"?');
  });

  it('rejects an unknown root with no suggestion', () => {
    const errors = check('$.foo.bar');
    expect(errors).toHaveLength(1);
    expect(errors[0]).not.toContain('Did you mean');
  });

  it.each([
    ['$.match.request.header.x-trace-id', '$.match.request.headers.x-trace-id'],
    ['$.response.header.location', '$.response.headers.location'],
    ['$.matches[0].response.header', '$.matches[0].response.headers'],
  ])('rejects "header" in %s', (path, fixed) => {
    const errors = check(path);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(`Did you mean "${fixed}"?`);
  });

  it('accepts a body field that happens to be called header', () => {
    expect(check('$.response.body.header.title')).toEqual([]);
  });
});

describe('DOCUMENT_ROOTS', () => {
  // The test agent builds the document these paths run against; this keeps
  // the validator's list in step with it
  it('matches the root keys the test agent sets', () => {
    const dir = path.resolve(__dirname, '../../services/test-agent');
    const keys = new Set<string>();
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.go') || file.endsWith('_test.go')) {
        continue;
      }
      const src = fs.readFileSync(path.join(dir, file), 'utf8');
      const literal = src.match(
        /rootCtx := map\[string\]interface\{\}\{([\s\S]*?)\n\t\}/,
      );
      for (const m of literal?.[1].matchAll(/"(\w+)":/g) ?? []) {
        keys.add(m[1]);
      }
      for (const m of src.matchAll(/rootCtx\["(\w+)"\] =/g)) {
        keys.add(m[1]);
      }
    }
    expect([...keys].sort()).toEqual([...DOCUMENT_ROOTS].sort());
  });
});
