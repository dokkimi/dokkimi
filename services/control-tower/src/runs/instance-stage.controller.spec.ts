import {
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { InstanceStageController } from './instance-stage.controller';
import { NamespaceLifecycleService } from '../namespace-lifecycle/namespace-lifecycle.service';

describe('InstanceStageController', () => {
  let app: INestApplication;

  const lifecycle = { deployStage: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [InstanceStageController],
      providers: [{ provide: NamespaceLifecycleService, useValue: lifecycle }],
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
    lifecycle.deployStage.mockReset().mockResolvedValue(undefined);
  });

  const runStage = (body: object) =>
    request(app.getHttpServer()).post('/instances/inst-1/run-stage').send(body);

  it('deploys the requested stage', async () => {
    const res = await runStage({ stage: 2 }).expect(201);

    expect(res.body).toEqual({ deployed: true });
    expect(lifecycle.deployStage).toHaveBeenCalledWith('inst-1', 2);
  });

  it.each([[{}], [{ stage: -1 }], [{ stage: 1.5 }], [{ stage: '1' }]])(
    'refuses %j',
    async (body) => {
      await runStage(body).expect(400);
      expect(lifecycle.deployStage).not.toHaveBeenCalled();
    },
  );

  it('passes an HTTP error through', async () => {
    lifecycle.deployStage.mockRejectedValue(
      new NotFoundException('Instance inst-1 not found'),
    );

    const res = await runStage({ stage: 0 }).expect(404);
    expect(res.body.message).toBe('Instance inst-1 not found');
  });

  it('turns any other failure into a 500 with its message', async () => {
    lifecycle.deployStage.mockRejectedValue(
      new Error('image pull failed: users-api:latest'),
    );

    const res = await runStage({ stage: 0 }).expect(500);
    expect(res.body.message).toBe('image pull failed: users-api:latest');
  });
});
