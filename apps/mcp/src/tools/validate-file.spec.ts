import * as fs from 'fs';
import * as path from 'path';
import { createMockServer, parseContent } from './__helpers__/mock-server';
import { createProject } from './__helpers__/temp-project';
import { registerValidateFile } from './validate-file';

const testsYaml = (step: string) => `tests:
  - name: Create an order
    steps:
      - name: ${step}
        action:
          type: httpRequest
          method: POST
          url: api/orders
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
    '.dokkimi/definitions/orders.yaml': `name: orders
items:
  - $ref: ../shared/api.yaml
${testsYaml('POST /orders returns 201')}`,
  });
  dir = path.join(root, '.dokkimi');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true });
});

function write(file: string, content: string) {
  fs.writeFileSync(path.join(dir, 'definitions', file), content);
}

async function validate(target: string) {
  const { server, call } = createMockServer();
  registerValidateFile(server);
  const result = await call('validate_file', { target });
  return { ...parseContent(result), isError: result.isError };
}

describe('validate_file', () => {
  it('accepts a valid definition', async () => {
    expect(await validate(path.join(dir, 'definitions/orders.yaml'))).toEqual({
      valid: true,
      errors: [],
      warnings: [],
      isError: undefined,
    });
  });

  it('reports each error with its file', async () => {
    const file = path.join(dir, 'definitions/typo.yaml');
    write(
      'typo.yaml',
      `name: typo
items:
  - $ref: ../shared/missing.yaml
tests:
  - name: t
    step: []
`,
    );

    const result = await validate(file);

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      { message: expect.stringContaining('missing.yaml'), path: file },
    ]);
  });

  it('reports a YAML syntax error', async () => {
    write('broken.yaml', 'name: broken\nitems: [\n');

    const result = await validate(path.join(dir, 'definitions/broken.yaml'));

    expect(result.valid).toBe(false);
    expect(result.errors[0].message).toMatch(/Parse error/);
  });

  it('reports a config variable that is not set', async () => {
    write(
      'unset.yaml',
      `name: unset
items:
  - type: SERVICE
    name: web
    image: \${{NOPE}}/web
    port: 80
${testsYaml('s')}`,
    );

    const result = await validate(path.join(dir, 'definitions/unset.yaml'));

    expect(result.valid).toBe(false);
    expect(result.errors[0].message).toMatch(/\$\{\{NOPE\}\}/);
  });

  it('keeps warnings apart from errors', async () => {
    write(
      'no-image.yaml',
      `name: no-image
items:
  - type: SERVICE
    name: api
    port: 3000
    healthCheck: /health
${testsYaml('s')}`,
    );

    const result = await validate(path.join(dir, 'definitions/no-image.yaml'));

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      {
        message: expect.stringContaining('should have "image"'),
        path: path.join(dir, 'definitions/no-image.yaml'),
      },
    ]);
  });

  it('validates every definition in a folder', async () => {
    write('broken.yaml', 'name: broken\nitems: [\n');

    const result = await validate(path.join(dir, 'definitions'));

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      expect.objectContaining({
        path: path.join(dir, 'definitions/broken.yaml'),
      }),
    ]);
  });

  it('is not valid when the file does not exist', async () => {
    const result = await validate(path.join(dir, 'definitions/nope.yaml'));

    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      {
        message: 'File not found',
        path: path.join(dir, 'definitions/nope.yaml'),
      },
    ]);
  });
});
