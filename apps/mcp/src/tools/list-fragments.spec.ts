import * as fs from 'fs';
import * as path from 'path';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { createProject } from './__helpers__/temp-project';
import { registerListFragments } from './list-fragments';

let root: string;

beforeEach(() => {
  root = createProject({
    '.dokkimi/config.yaml': 'env:\n  REGISTRY: ghcr.io/acme\n',
    '.dokkimi/shared/api.yaml':
      'type: SERVICE\nname: api\ndescription: Orders API\nimage: ${{REGISTRY}}/api:1.0\nport: 3000\nhealthCheck: /health\n',
    '.dokkimi/shared/stripe.json': JSON.stringify({
      type: 'MOCK',
      mockTarget: 'api.stripe.com',
      mockPath: '/v1/*',
    }),
    '.dokkimi/shared/create-order.yaml': `name: Create order
description: POST an order
action:
  type: httpRequest
  method: POST
  url: api/orders
`,
    '.dokkimi/shared/login-flow.yaml': `steps:
  - visit: /login
  - click: "[data-testid='login-btn']"
`,
    '.dokkimi/shared/db-vars.json': JSON.stringify({ dbUser: 'app' }),
    '.dokkimi/shared/broken.yaml': 'type: DATABASE\nname: [\n',
    '.dokkimi/definitions/orders.yaml': `name: orders
items:
  - $ref: ../shared/api.yaml
tests:
  - name: Create an order
    steps: []
`,
  });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true });
});

async function list(projectPath: string) {
  const { server, call } = createMockServer();
  registerListFragments(server);
  return call('list_fragments', { projectPath });
}

describe('list_fragments', () => {
  // Before, only item fragments were listed: action and sub-step fragments,
  // the forms `$ref` takes on a step's action and in a UI action's steps, weren't
  it('lists item, action and UI sub-step fragments, not definitions, config or unparseable files', async () => {
    const result = await list(root);
    const { fragments } = parseContent(result);

    expect(result.isError).toBeUndefined();
    expect(
      fragments.sort((a: { name: string }, b: { name: string }) =>
        a.name.localeCompare(b.name),
      ),
    ).toEqual([
      {
        filePath: path.join(root, '.dokkimi/shared/api.yaml'),
        type: 'service',
        name: 'api',
        description: 'Orders API',
      },
      {
        filePath: path.join(root, '.dokkimi/shared/create-order.yaml'),
        type: 'action',
        name: 'Create order',
        description: 'POST an order',
      },
      // A fragment without a name is named after its file
      {
        filePath: path.join(root, '.dokkimi/shared/login-flow.yaml'),
        type: 'steps',
        name: 'login-flow',
      },
      {
        filePath: path.join(root, '.dokkimi/shared/stripe.json'),
        type: 'mock',
        name: 'stripe',
      },
    ]);
  });

  it('is an error when there is no .dokkimi/ folder', async () => {
    fs.rmSync(path.join(root, '.dokkimi'), { recursive: true });

    const result = await list(root);

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/No .dokkimi\/ folder found/);
  });
});
