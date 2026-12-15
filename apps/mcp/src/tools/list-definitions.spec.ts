import * as fs from 'fs';
import * as path from 'path';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { createProject } from './__helpers__/temp-project';
import { registerListDefinitions } from './list-definitions';

let root: string;

beforeEach(() => {
  root = createProject({
    '.dokkimi/config.yaml': 'env:\n  REGISTRY: ghcr.io/acme\n',
    '.dokkimi/shared/api.yaml':
      'type: SERVICE\nname: api\nimage: ${{REGISTRY}}/api:1.0\nport: 3000\nhealthCheck: /health\n',
    '.dokkimi/definitions/orders.yaml': `name: orders
items:
  - $ref: ../shared/api.yaml
  - type: DATABASE
    name: postgres-db
    database: postgres
tests:
  - name: Create an order
    steps: []
  - name: Refund an order
    steps: []
`,
    '.dokkimi/definitions/nested/health.json': JSON.stringify({
      name: 'health',
      items: [{ $ref: '../../shared/api.yaml' }],
    }),
    '.dokkimi/definitions/broken.yaml': 'name: broken\nitems: [\n',
    '.dokkimi/definitions/wip.yaml': '# nothing here yet\n',
    'src/index.ts': 'export {};\n',
  });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true });
});

async function list(projectPath: string) {
  const { server, call } = createMockServer();
  registerListDefinitions(server);
  return call('list_definitions', { projectPath });
}

describe('list_definitions', () => {
  it('lists runnable definitions with their item and test counts', async () => {
    const result = await list(root);
    const { definitions } = parseContent(result);

    expect(result.isError).toBeUndefined();
    expect(
      definitions.sort((a: { name: string }, b: { name: string }) =>
        a.name.localeCompare(b.name),
      ),
    ).toEqual([
      {
        filePath: path.join(root, '.dokkimi/definitions/nested/health.json'),
        name: 'health',
        itemCount: 1,
        testCount: 0,
      },
      {
        filePath: path.join(root, '.dokkimi/definitions/orders.yaml'),
        name: 'orders',
        itemCount: 2,
        testCount: 2,
      },
    ]);
  });

  it('finds the .dokkimi/ folder from a subdirectory', async () => {
    const { definitions } = parseContent(await list(path.join(root, 'src')));

    expect(definitions).toHaveLength(2);
  });

  it('is an error when there is no .dokkimi/ folder', async () => {
    fs.rmSync(path.join(root, '.dokkimi'), { recursive: true });

    const result = await list(root);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/No .dokkimi\/ folder found/);
  });
});
