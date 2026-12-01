import {
  Body,
  Controller,
  Get,
  INestApplication,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthModule } from './auth.module';
import { CtAuthService } from './ct-auth.service';
import { CallerOf, PublicRoute, SidecarRoute } from './auth.decorators';
import type { Caller } from './ct-auth.service';
import { hostnameOf } from './ct-auth.guard';

jest.mock('@dokkimi/config', () => ({
  ...jest.requireActual('@dokkimi/config'),
  getConfig: () => ({ services: { controlTower: { host: 'ct.example' } } }),
}));

const DAEMON = 'daemon-secret';

@Controller()
class FakeController {
  @Get('open')
  @PublicRoute()
  open(@CallerOf() caller: Caller | null) {
    return { caller: caller?.kind ?? null };
  }

  @Post('runs')
  runs() {
    return { ok: true };
  }

  @Post('logs/http')
  @SidecarRoute({ instanceField: 'instanceId' })
  log(@Body() body: unknown) {
    return body;
  }

  @Post('test-complete')
  @SidecarRoute({ instanceField: 'testRunId' })
  complete(@Body() body: unknown) {
    return body;
  }

  @Post('instances/:instanceId/run-stage')
  @SidecarRoute({ instanceParam: 'instanceId' })
  stage(@Param('instanceId') instanceId: string) {
    return { instanceId };
  }

  @Post('artifacts')
  @SidecarRoute({ instanceField: 'instanceId' })
  @UseInterceptors(FileInterceptor('payload'))
  artifact(@UploadedFile() file: Express.Multer.File, @Body() body: unknown) {
    return { body, size: file?.size };
  }
}

describe('Control Tower auth', () => {
  let app: INestApplication;
  let auth: CtAuthService;
  let instanceToken: string;

  beforeAll(async () => {
    process.env.DOKKIMI_CT_TOKEN = DAEMON;
    process.env.DOKKIMI_CT_ALLOWED_HOSTS = 'control-tower, other-name';
    const module = await Test.createTestingModule({
      imports: [AuthModule],
      controllers: [FakeController],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    auth = app.get(CtAuthService);
  });

  afterAll(async () => {
    await app.close();
    delete process.env.DOKKIMI_CT_TOKEN;
    delete process.env.DOKKIMI_CT_ALLOWED_HOSTS;
  });

  beforeEach(() => {
    instanceToken = auth.issueInstanceToken('inst-a', ['item-a1', 'item-a2']);
    auth.issueInstanceToken('inst-b', ['item-b1']);
  });

  afterEach(() => {
    auth.revokeInstanceToken('inst-a');
    auth.revokeInstanceToken('inst-b');
  });

  const http = () => request(app.getHttpServer());
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  describe('tokens', () => {
    it('refuses a request with no token', async () => {
      const res = await http().post('/runs');
      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Unauthorized');
    });

    it('refuses a wrong secret, for either kind', async () => {
      await http().post('/runs').set(bearer('nope')).expect(401);
      await http()
        .post('/logs/http')
        .set(bearer('inst-a.wrong'))
        .send({ instanceId: 'inst-a' })
        .expect(401);
    });

    it('lets the daemon token call any route', async () => {
      await http().post('/runs').set(bearer(DAEMON)).expect(201);
    });

    it('keeps the body instance with the daemon token', async () => {
      const res = await http()
        .post('/logs/http')
        .set(bearer(DAEMON))
        .send({ instanceId: 'made-up', instanceItemId: 'made-up-item' })
        .expect(201);
      expect(res.body.instanceId).toBe('made-up');
    });

    it('refuses an instance token on a non-sidecar route', async () => {
      await http().post('/runs').set(bearer(instanceToken)).expect(401);
    });

    it('stops working when its instance ends', async () => {
      auth.revokeInstanceToken('inst-a');
      await http()
        .post('/logs/http')
        .set(bearer(instanceToken))
        .send({ instanceId: 'inst-a' })
        .expect(401);
    });
  });

  describe('sidecar binding', () => {
    it("replaces another instance's ID in the body with its own", async () => {
      const res = await http()
        .post('/logs/http')
        .set(bearer(instanceToken))
        .send({ instanceId: 'inst-b', instanceItemId: 'item-a1' })
        .expect(201);
      expect(res.body.instanceId).toBe('inst-a');
    });

    it('sets the instance on every entry of an array', async () => {
      const res = await http()
        .post('/logs/http')
        .set(bearer(instanceToken))
        .send([
          { instanceId: 'inst-b' },
          { instanceId: 'x', instanceItemId: 'item-a2' },
        ])
        .expect(201);
      expect(res.body.map((e: { instanceId: string }) => e.instanceId)).toEqual(
        ['inst-a', 'inst-a'],
      );
    });

    it("refuses another instance's item, also inside an array", async () => {
      await http()
        .post('/logs/http')
        .set(bearer(instanceToken))
        .send({ instanceId: 'inst-a', instanceItemId: 'item-b1' })
        .expect(403);
      await http()
        .post('/logs/http')
        .set(bearer(instanceToken))
        .send([{ instanceItemId: 'item-a1' }, { instanceItemId: 'item-b1' }])
        .expect(403);
    });

    it('sets testRunId from the token', async () => {
      const res = await http()
        .post('/test-complete')
        .set(bearer(instanceToken))
        .send({ testRunId: 'inst-b' })
        .expect(201);
      expect(res.body.testRunId).toBe('inst-a');
    });

    it('lets run-stage through only for its own instance', async () => {
      await http()
        .post('/instances/inst-a/run-stage')
        .set(bearer(instanceToken))
        .expect(201);
      await http()
        .post('/instances/inst-b/run-stage')
        .set(bearer(instanceToken))
        .expect(401);
    });

    it('binds a multipart body too', async () => {
      const res = await http()
        .post('/artifacts')
        .set(bearer(instanceToken))
        .field('instanceId', 'inst-b')
        .attach('payload', Buffer.from('png'), 'a.png')
        .expect(201);
      expect(res.body.body.instanceId).toBe('inst-a');
      expect(res.body.size).toBe(3);
    });
  });

  describe('open route', () => {
    it('is open, and sees who is calling', async () => {
      expect((await http().get('/open').expect(200)).body.caller).toBeNull();
      expect(
        (await http().get('/open').set(bearer(DAEMON)).expect(200)).body.caller,
      ).toBe('daemon');
    });
  });

  describe('Host check', () => {
    it.each([
      'localhost:19001',
      '127.0.0.1:19001',
      '[::1]:19001',
      '0.0.0.0:19001',
      'host.docker.internal:19001',
      'ct.example:19001',
      'control-tower',
      'Other-Name:19001',
      '172.18.0.5:19001',
      '10.0.0.5',
      '[fe80::1]:19001',
    ])('allows %s', async (host) => {
      await http().get('/open').set('Host', host).expect(200);
    });

    it.each([
      'evil.example:19001',
      'localhost.evil.example',
      'evil.example',
      '127.0.0.1.evil.example',
    ])('refuses %s, even with the daemon token', async (host) => {
      await http()
        .get('/open')
        .set('Host', host)
        .set(bearer(DAEMON))
        .expect(403);
    });
  });
});

describe('hostnameOf', () => {
  it('drops the port', () => {
    expect(hostnameOf('localhost:19001')).toBe('localhost');
    expect(hostnameOf('[::1]:19001')).toBe('[::1]');
    expect(hostnameOf('Example')).toBe('example');
    expect(hostnameOf(undefined)).toBeUndefined();
  });
});
