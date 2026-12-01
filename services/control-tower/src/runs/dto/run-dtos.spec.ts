import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateRunDto } from './create-run.dto';
import { DefinitionDto } from './submit-instance.dto';

const createErrors = (body: object) =>
  validateSync(plainToInstance(CreateRunDto, body));

describe('CreateRunDto', () => {
  it('accepts an absolute projectPath, or none', () => {
    expect(createErrors({ definitions: ['a'] })).toEqual([]);
    expect(
      createErrors({ definitions: ['a'], projectPath: '/Users/x/p' }),
    ).toEqual([]);
    expect(
      createErrors({ definitions: ['a'], projectPath: 'C:\\Users\\x' }),
    ).toEqual([]);
  });

  it.each(['rel/path', '../x', 'a/../../..'])(
    'rejects a relative projectPath: %j',
    (projectPath) => {
      expect(createErrors({ definitions: ['a'], projectPath })).not.toEqual([]);
    },
  );

  it('accepts a name with dots in it', () => {
    expect(createErrors({ definitions: ['v1..2', 'a.b'] })).toEqual([]);
  });

  it.each(['../x', 'a/b', '..', '.'])('rejects definition name %j', (name) => {
    expect(createErrors({ definitions: ['ok', name] })).not.toEqual([]);
  });
});

describe('DefinitionDto', () => {
  const errors = (body: object) =>
    validateSync(plainToInstance(DefinitionDto, body));

  it('rejects a definition name with ..', () => {
    expect(errors({ name: '../x', items: [] })).not.toEqual([]);
  });

  it('rejects an item name that is not a DNS label', () => {
    expect(
      errors({ name: 'd', items: [{ name: '../x', type: 'SERVICE' }] }),
    ).not.toEqual([]);
    expect(
      errors({ name: 'd', items: [{ name: 'api', type: 'SERVICE' }] }),
    ).toEqual([]);
  });
});
