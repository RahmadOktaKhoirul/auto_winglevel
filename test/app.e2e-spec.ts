import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';

describe('AppController (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close(); // mematikan timer + relay OFF (onModuleDestroy)
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer()).get('/').expect(200);
  });

  it('/health (GET)', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect((res) => expect(res.body.ok).toBe(true));
  });

  it('/api/state (GET) — seluruh graph DI terisi & loop kontrol berjalan', () => {
    return request(app.getHttpServer())
      .get('/api/state')
      .expect(200)
      .expect((res) => {
        expect(res.body.leveling).toBeDefined();
        expect(typeof res.body.leveling.state).toBe('string');
        expect(['instan', 'standar']).toContain(res.body.leveling.profile);
        expect(res.body.hmi).toBeDefined();
        expect(res.body.mqtt).toBeDefined();
      });
  });

  it('/api/mode (POST) — ganti mode MANUAL lalu AUTO', async () => {
    await request(app.getHttpServer())
      .post('/api/mode')
      .send({ mode: 'MANUAL' })
      .expect(201)
      .expect((res) => expect(res.body.mode).toBe('MANUAL'));

    await request(app.getHttpServer())
      .post('/api/mode')
      .send({ mode: 'AUTO' })
      .expect(201)
      .expect((res) => expect(res.body.mode).toBe('AUTO'));
  });
});
