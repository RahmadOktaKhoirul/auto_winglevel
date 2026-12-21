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

  it('/api/sensors (GET) — snapshot nilai sensor + umur data', async () => {
    await request(app.getHttpServer())
      .get('/api/sensors')
      .expect(200)
      .expect((res) => {
        const b = res.body;
        expect(typeof b.t).toBe('number');
        expect(['sim', 'rs485']).toContain(b.serialMode);
        expect(typeof b.connected).toBe('boolean');

        expect(Array.isArray(b.sensors)).toBe(true);
        expect(b.sensors).toHaveLength(3);
        expect(b.sensors.map((s: { key: string }) => s.key)).toEqual([
          'c',
          'l',
          'r',
        ]);
        for (const s of b.sensors) {
          expect(s.addr).toMatch(/^0x[0-9a-f]+$/);
          expect(typeof s.label).toBe('string');
          expect(typeof s.stale).toBe('boolean');
          // mode sim: sudut terisi; null hanya bila belum pernah ada frame valid
          if (s.deg !== null) expect(Number.isFinite(s.deg)).toBe(true);
        }

        expect(typeof b.control.state).toBe('string');
        expect(['AUTO', 'MANUAL']).toContain(b.control.mode);
        expect(typeof b.control.estop).toBe('boolean');
        expect(['instan', 'standar']).toContain(b.control.profile);
        expect(b.relay).toBeDefined();
        expect(b.relay.L).toMatchObject({
          on: expect.any(Boolean),
          dir: expect.any(Number),
        });
        expect(b.relay.R).toMatchObject({
          on: expect.any(Boolean),
          dir: expect.any(Number),
        });

        // batas logika kontrol — sumber angka panel panduan /dashboard
        expect(b.limits).toBeDefined();
        expect(b.limits.deadband).toBeCloseTo(1.2, 5);
        expect(b.limits.limitMin).toBe(-8);
        expect(b.limits.limitMax).toBe(15);
        expect(b.limits.emerResume).toBe(-5);
        expect(typeof b.limits.rodRateDegS).toBe('number');
      });
  });

  it('/api/sensors (GET) — timestamp maju; nilai bergerak (khusus mode sim)', async () => {
    const first = await request(app.getHttpServer())
      .get('/api/sensors')
      .expect(200);
    await new Promise((r) => setTimeout(r, 1200));
    const second = await request(app.getHttpServer())
      .get('/api/sensors')
      .expect(200);

    expect(second.body.t).toBeGreaterThan(first.body.t);
    expect(second.body.serialMode).toBe(first.body.serialMode);

    const degOf = (b: typeof first.body) =>
      b.sensors.map((s: { deg: number | null }) => s.deg).join(',');

    if (second.body.serialMode === 'sim') {
      // mini-plant terus bergerak → sudut wajib berbeda antar panggilan
      expect(degOf(second.body)).not.toBe(degOf(first.body));
    } else {
      // rs485: frame yang valid harus segar (< 1 dtk), null hanya bila belum ada frame
      for (const s of second.body.sensors) {
        if (s.deg !== null) expect(s.ageMs).toBeLessThan(1000);
      }
    }
  });

  it('/dashboard (GET) — halaman tampilan realtime disajikan tanpa cache', () => {
    return request(app.getHttpServer())
      .get('/dashboard')
      .expect(200)
      .expect('Content-Type', /html/)
      .expect('Cache-Control', 'no-store')
      .expect((res) => {
        expect(res.text).toContain('/api/sensors');
        expect(res.text).toContain('Sensor Realtime');
        // panel 3D + panduan
        expect(res.text).toContain('Orientasi Unit (3D)');
        expect(res.text).toContain('Harus bagaimana');
        expect(res.text).toContain('rotateZ');
        // aset render: chassis + sayap dari simulasi
        expect(res.text).toContain('model.png');
        expect(res.text).toContain('boom_left.png');
        expect(res.text).toContain('boom_right.png');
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
