import { ActuatorService } from './actuator.service';

/** Stub ConfigService + jam buatan (deterministik untuk watchdog/dead-time). */
function makeService() {
  const cfg = { actuatorMode: 'sim', relayActiveHigh: true };
  const stub = { get: () => cfg } as never;
  const svc = new ActuatorService(stub);
  let t = 0;
  svc.setClock(() => t);
  svc.onModuleInit();
  return {
    svc,
    now: () => t,
    advance: (ms: number) => {
      t += ms;
      return t;
    },
  };
}

const OFF = { on: false, dir: 0 as const };
/** apply() selalu menerima peta KEDUA sayap (seperti di loop produksi). */
const both = (l: { on: boolean; dir: -1 | 0 | 1 }, r: { on: boolean; dir: -1 | 0 | 1 }) => ({
  L: l,
  R: r,
});
const only = (side: 'L' | 'R', on: boolean, dir: -1 | 0 | 1) =>
  side === 'L' ? both({ on, dir }, OFF) : both(OFF, { on, dir });

describe('ActuatorService', () => {
  let env: ReturnType<typeof makeService>;
  let svc: ActuatorService;

  beforeEach(() => {
    env = makeService();
    svc = env.svc;
  });
  afterEach(() => {
    svc.onModuleDestroy();
  });

  it('semua relay OFF saat boot', () => {
    expect(svc.getStates()).toEqual({ L: OFF, R: OFF });
  });

  it('menghidupkan koil sesuai arah perintah', () => {
    svc.apply(only('L', true, 1), env.now());
    expect(svc.getStates().L).toEqual({ on: true, dir: 1 });
    env.advance(10);
    svc.apply(only('L', false, 0), env.now());
    expect(svc.getStates().L).toEqual({ on: false, dir: 0 });
  });

  it('INTERLOCK: ganti arah selalu melewati kondisi kedua koil MATI + dead-time', () => {
    svc.apply(only('L', true, 1), env.now()); // t = 0
    expect(svc.getStates().L.dir).toBe(1);

    // ganti arah → langsung mati (tidak pernah NAIK & TURUN bersamaan)
    env.advance(10);
    svc.apply(only('L', true, -1), env.now());
    expect(svc.getStates().L).toEqual({ on: false, dir: 0 });

    // masih dalam dead-time (40 ms) → tetap mati
    env.advance(39);
    svc.apply(only('L', true, -1), env.now()); // t = 49
    expect(svc.getStates().L.on).toBe(false);

    // lewat dead-time → arah baru menyala
    env.advance(1);
    svc.apply(only('L', true, -1), env.now()); // t = 50
    expect(svc.getStates().L).toEqual({ on: true, dir: -1 });
  });

  it('WATCHDOG: tanpa perintah loop > 100 ms → semua relay OFF', () => {
    svc.apply(both({ on: true, dir: 1 }, { on: true, dir: -1 }), env.now()); // t = 0
    expect(svc.getStates().L.on).toBe(true);
    expect(svc.getStates().R.on).toBe(true);

    env.advance(99);
    svc.checkWatchdog(env.now()); // masih dalam toleransi
    expect(svc.getStates().L.on).toBe(true);

    env.advance(2);
    svc.checkWatchdog(env.now()); // loop dianggap mati
    expect(svc.getStates()).toEqual({ L: OFF, R: OFF });
  });

  it('allOff mematikan kedua sayap', () => {
    svc.apply(both({ on: true, dir: 1 }, { on: true, dir: -1 }), env.now());
    svc.allOff('uji');
    expect(svc.getStates()).toEqual({ L: OFF, R: OFF });
  });
});
