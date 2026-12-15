import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { TestCompletionDto } from './runs/dto/test-completion.dto';
import { HttpLogMessageDto } from './log-processing/dto/http-log-message.dto';
import { DatabaseLogMessageDto } from './log-processing/dto/database-log-message.dto';
import { TestExecutionLogMessageDto } from './log-processing/dto/test-execution-log-message.dto';
import { TestValidationLogMessageDto } from './log-processing/dto/test-validation-log-message.dto';

// The Go sidecars' contract tests marshal their structs and compare them to
// these same files, so a field renamed on either side fails one of the two.
const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(
      join(__dirname, '../../../shared/contracts', `${name}.json`),
      'utf8',
    ),
  );

// Same options as the global pipe in main.ts
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
  disableErrorMessages: false,
});

const accept = (metatype: new () => object, body: object) =>
  pipe.transform(body, { type: 'body', metatype });

const rejection = async (metatype: new () => object, body: object) => {
  const err: unknown = await accept(metatype, body).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(BadRequestException);
  return (err as BadRequestException).getResponse();
};

const contracts: [string, new () => object, string][] = [
  ['test-complete', TestCompletionDto, 'status'],
  ['logs-http', HttpLogMessageDto, 'method'],
  ['logs-database', DatabaseLogMessageDto, 'databaseType'],
  ['logs-test-execution', TestExecutionLogMessageDto, 'eventType'],
  ['logs-test-execution-interceptor', TestExecutionLogMessageDto, 'eventType'],
  ['logs-test-validation', TestValidationLogMessageDto, 'assertions'],
];

describe('sidecar payload contracts', () => {
  describe.each(contracts)('%s', (name, metatype, requiredField) => {
    it('is accepted, with every field kept as sent', async () => {
      const body = fixture(name);
      const dto = await accept(metatype, body);

      expect(dto).toBeInstanceOf(metatype);
      // A plain JSON round trip drops the class instances, leaving what the
      // services read; nothing may be stripped or converted on the way
      expect(JSON.parse(JSON.stringify(dto))).toEqual(body);
    });

    it(`is rejected when ${requiredField} arrives under another name`, async () => {
      const { [requiredField]: value, ...rest } = fixture(name);

      const response = await rejection(metatype, { ...rest, result: value });

      expect(JSON.stringify(response)).toContain(requiredField);
      expect(JSON.stringify(response)).toContain(
        'property result should not exist',
      );
    });
  });

  it('test-complete: a status other than success or failure is rejected', async () => {
    await rejection(TestCompletionDto, {
      ...fixture('test-complete'),
      status: 'passed',
    });
  });

  it('test-complete: a step execution without its timing is rejected', async () => {
    const body = fixture('test-complete');
    await rejection(TestCompletionDto, {
      ...body,
      stepExecutions: [{ stepIndex: 0, startTime: '2026-12-12T10:15:02Z' }],
    });
  });

  // The db-proxy sends DATABASE_TYPE as written in the definition
  it.each(['postgres', 'mysql', 'mongodb', 'redis'])(
    'logs-database: databaseType %s from a definition is accepted',
    async (databaseType) => {
      const dto = await accept(DatabaseLogMessageDto, {
        ...fixture('logs-database'),
        databaseType,
      });
      expect(dto).toMatchObject({ databaseType });
    },
  );

  it('logs-http: a body that is not JSON arrives as a string and stays one', async () => {
    const dto = await accept(HttpLogMessageDto, {
      ...fixture('logs-http'),
      requestBody: 'name=ada&plan=pro',
      responseBody: '<html>Payment Required</html>',
    });
    expect(dto).toMatchObject({
      requestBody: 'name=ada&plan=pro',
      responseBody: '<html>Payment Required</html>',
    });
  });

  it('logs-test-validation: expected and actual keep their JSON types', async () => {
    const body = fixture('logs-test-validation');
    const assertions = [
      {
        path: 'a',
        operator: 'eq',
        passed: false,
        expected: false,
        actual: 'false',
        blockIndex: 0,
        resultKind: 'field',
      },
      {
        path: 'b',
        operator: 'eq',
        passed: false,
        expected: null,
        actual: { id: 1 },
        blockIndex: 0,
        resultKind: 'field',
      },
      {
        path: 'c',
        operator: 'contains',
        passed: true,
        expected: 'x',
        actual: ['x', 'y'],
        blockIndex: 1,
        resultKind: 'field',
      },
    ];

    const dto = await accept(TestValidationLogMessageDto, {
      ...body,
      assertions,
    });

    expect(JSON.parse(JSON.stringify(dto))).toEqual({ ...body, assertions });
  });
});
