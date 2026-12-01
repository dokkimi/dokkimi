import * as path from 'path';
import { DOKKIMI_DIR, projectRunsDir } from './paths';

describe('projectRunsDir', () => {
  it('strips a leading POSIX separator', () => {
    expect(projectRunsDir('/Users/x/proj')).toBe(
      path.join(DOKKIMI_DIR, 'runs', 'Users/x/proj'),
    );
  });

  it('strips a Windows drive letter and its separator', () => {
    expect(projectRunsDir('C:\\Users\\x\\proj')).toBe(
      path.join(DOKKIMI_DIR, 'runs', 'Users\\x\\proj'),
    );
  });

  it('strips a UNC prefix', () => {
    expect(projectRunsDir('\\\\server\\share\\proj')).toBe(
      path.join(DOKKIMI_DIR, 'runs', 'server\\share\\proj'),
    );
  });

  it('leaves no colon inside the generated segment', () => {
    // A colon is illegal in a Windows path component, so an embedded drive
    // letter makes the directory impossible to create (ENOENT on mkdir).
    const result = projectRunsDir('C:\\Users\\x\\proj');
    expect(result.slice(DOKKIMI_DIR.length)).not.toContain(':');
  });

  it('normalises before stripping, so .. stays inside runs', () => {
    expect(projectRunsDir('/a/../../..')).toBe(path.join(DOKKIMI_DIR, 'runs'));
    expect(projectRunsDir('/Users/x/../y/proj')).toBe(
      path.join(DOKKIMI_DIR, 'runs', 'Users/y/proj'),
    );
  });

  it('maps an empty path to runs itself', () => {
    expect(projectRunsDir('')).toBe(path.join(DOKKIMI_DIR, 'runs'));
  });

  it('is idempotent for an already-relative path', () => {
    expect(projectRunsDir('Users/x/proj')).toBe(
      path.join(DOKKIMI_DIR, 'runs', 'Users/x/proj'),
    );
  });
});
