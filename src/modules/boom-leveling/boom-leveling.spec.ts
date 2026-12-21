import { BOOM, PROFILES } from '../../shared/constants/boom.constants';
import { BoomController, ControlInput } from './boom-control';

/**
 * Replika `simulasi/_headless_test.js` — matriks skenario dokumen
 * diuji pada logika kontrol murni (tanpa GPIO/jaringan).
 */

const flat = (over: Partial<ControlInput> = {}): ControlInput => ({
  mode: 'AUTO',
  estop: false,
  thetaC: 0,
  thetaL: 0,
  thetaR: 0,
  heldL: 0,
  heldR: 0,
  ...over,
});

const tick = (c: BoomController, input: ControlInput) =>
  c.tick(BOOM.CONTROL_TICK, input);

/** Llewati BOOT & STABILIZE (1000 ms) dengan input datar. */
function boot(c: BoomController): void {
  for (let i = 0; i < Math.ceil(BOOM.BOOT_STABILIZE / BOOM.CONTROL_TICK); i++) {
    tick(c, flat());
  }
}

describe('BoomController — state machine', () => {
  it('masuk AUTO_MONITORING setelah BOOT & STABILIZE 1 detik', () => {
    const c = new BoomController('instan');
    expect(c.state).toBe('BOOT');
    for (let i = 0; i < 49; i++) tick(c, flat());
    expect(c.state).toBe('BOOT');
    tick(c, flat());
    expect(c.state).toBe('AUTO_MONITORING');
    expect(c.L.sub).toBe('HOLD');
    expect(c.L.pulses).toBe(0); // lahan datar → tanpa pulsa (dokumen §5)
  });

  it('alur roda kiri → sayap kiri PULSE NAIK, sayap kanan PULSE TURUN', () => {
    const c = new BoomController('instan');
    boot(c);
    tick(c, flat({ thetaC: -4, thetaL: -4, thetaR: 4 }));
    expect(c.L.relay.on).toBe(true);
    expect(c.L.relay.dir).toBe(1);
    expect(c.L.sub).toBe('PULSE NAIK');
    expect(c.R.relay.on).toBe(true);
    expect(c.R.relay.dir).toBe(-1);
    expect(c.R.sub).toBe('PULSE TURUN');
    expect(c.L.pulses).toBe(1);
  });

  it('timeout sensor (>250 ms) → SAFE_HOLD, relay OFF, alarm sekali, lalu pulih', () => {
    const c = new BoomController('instan');
    boot(c);
    for (let i = 0; i < 10; i++) tick(c, flat({ thetaR: null }));
    expect(c.state).toBe('SAFE_HOLD');
    expect(c.L.relay.on).toBe(false);
    expect(c.R.relay.on).toBe(false);
    expect(c.alarms).toBe(1); // tidak berlipat ganda

    tick(c, flat()); // sensor pulih
    expect(c.state).toBe('AUTO_MONITORING');
    expect(c.drainEvents().some((e) => e.msg.includes('pulih'))).toBe(true);
  });

  it('E-Stop → SAFE_HOLD seketika, dan hanya menghitung alarm sekali', () => {
    const c = new BoomController('instan');
    boot(c);
    for (let i = 0; i < 5; i++) tick(c, flat({ estop: true }));
    expect(c.state).toBe('SAFE_HOLD');
    expect(c.alarms).toBe(1);
    expect(c.L.relay.on).toBe(false);

    tick(c, flat());
    expect(c.state).toBe('AUTO_MONITORING');
  });

  it('EMERGENCY_LIFT sayap kanan pada θ=-8,5° lalu pemulihan bertahap', () => {
    const c = new BoomController('instan');
    boot(c);
    tick(c, flat({ thetaR: -8.5 }));
    expect(c.R.sub).toBe('EMERGENCY_LIFT');
    expect(c.R.relay.on).toBe(true);
    expect(c.R.relay.dir).toBe(1); // angkat terus-menerus tanpa pulsing
    expect(c.alarms).toBe(1);

    tick(c, flat({ thetaR: -7.9 })); // sudah di atas -8 → koreksi biasa
    expect(c.R.sub).toBe('PULSE NAIK');

    tick(c, flat({ thetaR: -0.5 })); // masuk deadband
    expect(c.R.sub).toBe('HOLD');
    expect(c.R.relay.on).toBe(false);
  });

  it('MANUAL: tuas menggerakkan relay sesuai arah, diblokir pada +15°', () => {
    const c = new BoomController('instan');
    boot(c);
    tick(c, flat({ mode: 'MANUAL', heldL: 1, thetaL: 10 }));
    expect(c.state).toBe('MANUAL');
    expect(c.L.relay.on).toBe(true);
    expect(c.L.relay.dir).toBe(1);
    expect(c.L.sub).toBe('MANUAL NAIK');

    tick(c, flat({ mode: 'MANUAL', heldL: 1, thetaL: 15 }));
    expect(c.L.relay.on).toBe(false); // over-stroke dicegah
    expect(c.L.sub).toBe('SIAP');

    tick(c, flat({ mode: 'MANUAL', heldR: -1, thetaR: 3 }));
    expect(c.R.relay.on).toBe(true);
    expect(c.R.relay.dir).toBe(-1);
    expect(c.R.sub).toBe('MANUAL TURUN');
  });

  it('batas atas +15° tetap mengizinkan TURUN (koreksi ke bawah)', () => {
    const c = new BoomController('instan');
    boot(c);
    tick(c, flat({ thetaL: 15.5 })); // err < 0 → arah TURUN
    expect(c.L.relay.dir).toBe(-1);
    expect(c.L.relay.on).toBe(true);
  });
});

describe('BoomController — performa koreksi (closed-loop mini plant)', () => {
  /** plant sederhana: θ_kiri = tc + h_kiri ; relay menggerakkan h. */
  function settleMs(profile: 'instan' | 'standar', startHL: number): number {
    const c = new BoomController(profile);
    boot(c);
    const rate = PROFILES[profile].rodRateDegS;
    const dt = BOOM.CONTROL_TICK / 1000;
    let hL = startHL;
    let hR = 0;
    for (let i = 1; i <= 1500; i++) {
      const thL = 0 + hL;
      const thR = 0 + hR;
      tick(c, flat({ thetaL: thL, thetaR: thR }));
      const cmd = c.getRelayCmds();
      if (cmd.L.on) hL += cmd.L.dir * rate * dt;
      if (cmd.R.on) hR += cmd.R.dir * rate * dt;
      if (Math.abs(hL) <= BOOM.DEADBAND && Math.abs(hR) <= BOOM.DEADBAND) {
        return i * BOOM.CONTROL_TICK;
      }
    }
    return Infinity;
  }

  it('profil INSTAN: koreksi 6° → deadband dalam < 500 ms', () => {
    const t = settleMs('instan', -6);
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThan(500);
  });

  it('profil STANDAR: koreksi 6° → deadband dalam 0,8–3 detik (pulsa 120/200 ms)', () => {
    const t = settleMs('standar', -6);
    expect(t).toBeGreaterThanOrEqual(800);
    expect(t).toBeLessThan(3000);
  });
});
