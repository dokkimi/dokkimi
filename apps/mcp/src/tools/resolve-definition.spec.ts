import * as fs from 'fs';
import * as path from 'path';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { createProject } from './__helpers__/temp-project';
import { registerResolveDefinition } from './resolve-definition';

const definition = (name: string, ref: string) => `name: ${name}
items:
  - $ref: ${ref}
tests:
  - name: Create an order
    steps:
      - name: POST /orders returns 201
        action:
          $ref: ../shared/create-order.yaml
          body:
            sku: xyz
        assertions:
          - assertions:
              - path: $.response.status
                operator: eq
                value: 201
`;

let root: string;
let dir: string;

beforeEach(() => {
  root = createProject({
    '.dokkimi/config.yaml': 'env:\n  REGISTRY: ghcr.io/acme\n',
    '.dokkimi/shared/api.yaml':
      'type: SERVICE\nname: api\nimage: ${{REGISTRY}}/api:1.0\nport: 3000\nhealthCheck: /health\n',
    '.dokkimi/shared/create-order.yaml':
      'name: Create order\naction:\n  type: httpRequest\n  method: POST\n  url: api/orders\n  body:\n    sku: abc\n',
    '.dokkimi/definitions/orders.yaml': definition(
      'orders',
      '../shared/api.yaml',
    ),
  });
  dir = path.join(root, '.dokkimi');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true });
});

async function resolve(filePath: string) {
  const { server, call } = createMockServer();
  registerResolveDefinition(server);
  const result = await call('resolve_definition', { filePath });
  return { ...parseContent(result), isError: result.isError };
}

describe('resolve_definition', () => {
  it('expands $ref items and actions and ${{VAR}} values', async () => {
    const result = await resolve(path.join(dir, 'definitions/orders.yaml'));

    expect(result.isError).toBeUndefined();
    expect(result.errors).toEqual([]);
    expect(result.resolved.items).toEqual([
      {
        type: 'SERVICE',
        name: 'api',
        image: 'ghcr.io/acme/api:1.0',
        port: 3000,
        healthCheck: '/health',
      },
    ]);
    // Inline fields override the fragment's
    expect(result.resolved.tests[0].steps[0].action).toEqual({
      type: 'httpRequest',
      method: 'POST',
      url: 'api/orders',
      body: { sku: 'xyz' },
    });
  });

  it('lists each definition by name for a folder', async () => {
    fs.writeFileSync(
      path.join(dir, 'definitions/refunds.yaml'),
      definition('refunds', '../shared/api.yaml'),
    );

    const result = await resolve(path.join(dir, 'definitions'));

    expect(result.resolved.map((d: { name: string }) => d.name).sort()).toEqual(
      ['orders', 'refunds'],
    );
  });

  it('is an error, with the reason, when a $ref is missing', async () => {
    const file = path.join(dir, 'definitions/bad.yaml');
    fs.writeFileSync(file, definition('bad', '../shared/missing.yaml'));

    const result = await resolve(file);

    expect(result.isError).toBe(true);
    expect(result.resolved).toBeNull();
    expect(result.errors).toEqual([
      {
        file,
        errors: [expect.stringContaining('missing.yaml')],
        warnings: [],
      },
    ]);
  });

  it('is an error when the file does not exist', async () => {
    const file = path.join(dir, 'definitions/nope.yaml');

    const result = await resolve(file);

    expect(result.isError).toBe(true);
    expect(result.resolved).toBeNull();
    expect(result.errors).toEqual([
      { file, errors: ['File not found'], warnings: [] },
    ]);
  });

  it('is an error when the file is a fragment, not a definition', async () => {
    const file = path.join(dir, 'shared/api.yaml');

    const result = await resolve(file);

    expect(result.isError).toBe(true);
    expect(result.resolved).toBeNull();
    expect(result.errors).toEqual([
      { file, errors: ['No definitions found'], warnings: [] },
    ]);
  });
});
