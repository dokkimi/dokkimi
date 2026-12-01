import * as os from 'os';
import * as path from 'path';

export const DOKKIMI_DIR = path.join(os.homedir(), '.dokkimi');

export function formatRunTimestamp(date: Date): string {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${y}${mo}${d}-${h}${mi}${s}`;
}

/**
 * Maps a project path to its runs directory under ~/.dokkimi/runs.
 *
 * The project path becomes a nested path segment, so anything that cannot
 * legally appear inside another path has to go first: the leading separator on
 * POSIX, and on Windows the drive letter — a colon is illegal in a path
 * component, so leaving `C:` in place produces an unwritable path.
 *
 * The path is normalised before it is stripped, so `..` in an absolute path
 * can't climb out of the runs directory (`/a/../../..` becomes `/`). A
 * relative path with `..` still can: Control Tower accepts only absolute ones.
 */
export function projectRunsDir(projectPath: string): string {
  const stripped = (projectPath ? path.normalize(projectPath) : '')
    .replace(/^[a-zA-Z]:/, '') // Windows drive letter
    .replace(/^[\\/]+/, '') // leading separator(s), including a UNC prefix
    .replace(/:/g, '_'); // any remaining colon is illegal on Windows
  return path.join(DOKKIMI_DIR, 'runs', stripped);
}

export function runDirPath(projectPath: string, createdAt: Date): string {
  return path.join(projectRunsDir(projectPath), formatRunTimestamp(createdAt));
}

export function dumpPath(
  projectPath: string,
  createdAt: Date,
  failed = false,
): string {
  return path.join(
    runDirPath(projectPath, createdAt),
    failed ? 'dump_failed.json' : 'dump.json',
  );
}
