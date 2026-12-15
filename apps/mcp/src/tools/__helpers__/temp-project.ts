import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * A project in a temp directory with `files` written under it, e.g.
 * `{ '.dokkimi/shared/api.yaml': '...' }`. Returns the project root.
 */
export function createProject(files: Record<string, string>): string {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-project-')),
  );
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}
