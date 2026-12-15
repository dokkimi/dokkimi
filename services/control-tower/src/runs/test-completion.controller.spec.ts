import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { TestCompletionController } from './test-completion.controller';
import { RunsService } from './runs.service';

describe('TestCompletionController', () => {
  let app: INestApplication;

  const runsService = {
    handleTestCompletion: jest.fn(),
    handleValidationComplete: jest.fn(),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TestCompletionController],
      providers: [{ provide: RunsService, useValue: runsService }],
    }).compile();
    app = module.createNestApplication();
    // The same pipe main.ts installs
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    runsService.handleTestCompletion.mockReset().mockResolvedValue(undefined);
    runsService.handleValidationComplete
      .mockReset()
      .mockResolvedValue(undefined);
  });

  const post = (body: object) =>
    request(app.getHttpServer()).post('/test-complete').send(body);

  it('refuses a status other than success or failure', async () => {
    await post({ testRunId: 'inst-1', status: 'passed' }).expect(400);
    expect(runsService.handleTestCompletion).not.toHaveBeenCalled();
  });

  it('refuses a body with no testRunId', async () => {
    await post({ status: 'success' }).expect(400);
    expect(runsService.handleTestCompletion).not.toHaveBeenCalled();
  });

  it('accepts a valid result and hands it to the runs service', async () => {
    const stepExecutions = [
      {
        stepIndex: 0,
        startTime: '2026-12-12T10:00:00.000Z',
        endTime: '2026-12-12T10:00:01.000Z',
      },
    ];
    await post({
      testRunId: 'inst-1',
      status: 'failure',
      message: 'Step 0 failed',
      stepExecutions,
    }).expect(202);

    expect(runsService.handleTestCompletion).toHaveBeenCalledWith(
      'inst-1',
      'failure',
      'Step 0 failed',
      stepExecutions,
    );
  });

  it('records a FAILED result when processing the result throws', async () => {
    runsService.handleTestCompletion.mockRejectedValue(new Error('db locked'));
    const fallback = new Promise((resolve) =>
      runsService.handleValidationComplete.mockImplementation(
        (...args: unknown[]) => resolve(args),
      ),
    );

    await post({ testRunId: 'inst-1', status: 'success' }).expect(202);

    expect(await fallback).toEqual([
      'inst-1',
      false,
      'Internal error during test completion: db locked',
    ]);
  });
});
