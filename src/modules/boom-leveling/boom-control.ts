import {
  BOOM,
  BoomProfile,
  PROFILES,
  ProfileName,
} from '../../shared/constants/boom.constants';

/**
 * Logika Automatic Boom Leveling — PORT 1:1 dari `simulasi/sim.js`
 * (controlTick / autoBoom / manual). Murni tanpa I/O → mudah diuji (spec).
 *
 *   BOOT (1 s) → IDLE/MANUAL → AUTO_MONITORING
 *   · error ≤ ±1,2°            → HOLD (relay OFF)
 *   · error > ±1,2°            → PULSE ON (120/60 ms) → SETTLING OFF (200/10 ms)
 *   · θ < -8,0°                → EMERGENCY_LIFT tanpa pulsa sampai θ > -5,0°
 *   · θ ≥ +15,0°               → blokir NAIK (LIMIT ATAS)
 *   · timeout sensor / E-Stop  → SAFE_HOLD, semua relay OFF
 */

export type SideKey = 'L' | 'R';
export type RelayDir = -1 | 0 | 1;
export type SystemState = 'BOOT' | 'IDLE' | 'MANUAL' | 'AUTO_MONITORING' | 'SAFE_HOLD';

export interface SideState {
  relay: { on: boolean; dir: RelayDir };
  emerg: boolean;
  pulse: { active: boolean; phase: 'ON' | 'OFF'; pt: number; dir: 1 | -1 };
  pulses: number;
  sub: string;
  limitLogged: boolean;
}

export interface ControlInput {
  mode: 'AUTO' | 'MANUAL';
  estop: boolean;
  thetaC: number | null; // null = tidak ada frame (timeout > 250 ms)
  thetaL: number | null;
  thetaR: number | null;
  heldL: RelayDir; // tuas manual operator
  heldR: RelayDir;
}

export interface ControlEvent {
  level: 'log' | 'alarm';
  msg: string;
}

export interface RelayCmd {
  on: boolean;
  dir: RelayDir;
}

const newSide = (): SideState => ({
  relay: { on: false, dir: 0 },
  emerg: false,
  pulse: { active: false, phase: 'OFF', pt: 0, dir: 1 },
  pulses: 0,
  sub: '-',
  limitLogged: false,
});

const label = (side: SideKey) => (side === 'L' ? 'kiri' : 'kanan');

export class BoomController {
  readonly L: SideState = newSide();
  readonly R: SideState = newSide();
  state: SystemState = 'BOOT';
  alarms = 0;
  private elapsed = 0;
  private holdLogged = false;
  private events: ControlEvent[] = [];

  constructor(readonly profileName: ProfileName = 'instan') {}

  get profile(): BoomProfile {
    return PROFILES[this.profileName];
  }

  reset(): void {
    Object.assign(this.L, newSide());
    Object.assign(this.R, newSide());
    this.state = 'BOOT';
    this.alarms = 0;
    this.elapsed = 0;
    this.holdLogged = false;
    this.events = [];
  }

  tick(dtMs: number, input: ControlInput): void {
    this.elapsed += dtMs;
    const { thetaC, thetaL, thetaR } = input;
    const down =
      thetaC === null || thetaL === null || thetaR === null;

    /* ---- SAFE_HOLD : E-Stop atau timeout RS485 > 250 ms ---- */
    if (input.estop || down) {
      this.allOff();
      this.state = 'SAFE_HOLD';
      this.L.sub = 'SAFE_HOLD';
      this.R.sub = 'SAFE_HOLD';
      if (!this.holdLogged) {
        this.holdLogged = true;
        this.alarms++;
        this.events.push({
          level: 'alarm',
          msg: input.estop
            ? 'E-STOP aktif → semua relay DIPUTUS (SAFE_HOLD)'
            : 'TIMEOUT RS485 > 250 ms → SAFE_HOLD, semua relay OFF',
        });
      }
      return;
    }
    if (this.holdLogged) {
      this.holdLogged = false;
      this.events.push({ level: 'log', msg: 'Sensor pulih → kembali beroperasi' });
    }

    /* ---- BOOT & STABILIZE ---- */
    if (this.elapsed < BOOM.BOOT_STABILIZE) {
      this.allOff();
      this.state = 'BOOT';
      this.L.sub = 'BOOT';
      this.R.sub = 'BOOT';
      return;
    }

    /* ---- IDLE / MANUAL ---- */
    if (input.mode === 'MANUAL') {
      this.state = 'MANUAL';
      this.manualSide('L', thetaL as number, input.heldL);
      this.manualSide('R', thetaR as number, input.heldR);
      return;
    }

    /* ---- AUTO_MONITORING ---- */
    this.state = 'AUTO_MONITORING';
    this.autoSide('L', thetaL as number, dtMs);
    this.autoSide('R', thetaR as number, dtMs);
  }

  getRelayCmds(): Record<SideKey, RelayCmd> {
    return {
      L: { on: this.L.relay.on, dir: this.L.relay.dir },
      R: { on: this.R.relay.on, dir: this.R.relay.dir },
    };
  }

  drainEvents(): ControlEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  // ------------------------------------------------------------------
  private allOff(): void {
    for (const b of [this.L, this.R]) {
      b.relay.on = false;
      b.relay.dir = 0;
      b.pulse.active = false;
      b.emerg = false;
    }
  }

  private manualSide(side: SideKey, th: number, held: RelayDir): void {
    const b = side === 'L' ? this.L : this.R;
    let ok = held !== 0;
    if (held > 0 && th >= BOOM.LIMIT_MAX) ok = false; // cegah over-stroke
    if (held < 0 && th <= -BOOM.STROKE_MAX) ok = false;
    b.emerg = false;
    b.pulse.active = false;
    b.relay.on = ok;
    b.relay.dir = ok ? held : 0;
    b.sub = ok
      ? held > 0
        ? 'MANUAL NAIK'
        : 'MANUAL TURUN'
      : Math.abs(th - BOOM.TARGET) <= BOOM.DEADBAND
      ? 'HOLD'
      : 'SIAP';
  }

  private autoSide(side: SideKey, th: number, dtMs: number): void {
    const b = side === 'L' ? this.L : this.R;
    const err = BOOM.TARGET - th;
    const pf = this.profile;

    /* EMERGENCY_LIFT : sudut melewati batas bawah */
    if (th < BOOM.LIMIT_MIN) {
      if (!b.emerg) {
        b.emerg = true;
        this.alarms++;
        this.events.push({
          level: 'alarm',
          msg:
            `EMERGENCY_LIFT sayap ${label(side)} — ` +
            `θ = ${th.toFixed(1)}° < -8,0°`,
        });
      }
      b.pulse.active = false;
      if (th > BOOM.EMER_RESUME) {
        b.emerg = false; // sudah aman → lanjut loop normal
      } else {
        b.relay.on = true;
        b.relay.dir = 1;
        b.sub = 'EMERGENCY_LIFT';
        return;
      }
    } else {
      b.emerg = false;
    }

    /* HOLD : error di dalam deadband */
    if (Math.abs(err) <= BOOM.DEADBAND) {
      b.pulse.active = false;
      b.relay.on = false;
      b.relay.dir = 0;
      b.sub = 'HOLD';
      return;
    }

    /* PULSE_ACTUATE → SETTLING */
    const p = b.pulse;
    if (!p.active) {
      p.active = true;
      p.phase = 'ON';
      p.pt = 0;
      p.dir = err > 0 ? 1 : -1;
      b.pulses++;
    }
    p.pt += dtMs;
    if (p.phase === 'ON' && p.pt >= pf.pulseOnMs) {
      p.phase = 'OFF';
      p.pt = 0;
    } else if (p.phase === 'OFF' && p.pt >= pf.pulseOffMs) {
      p.phase = 'ON';
      p.pt = 0;
      p.dir = BOOM.TARGET - th > 0 ? 1 : -1;
      b.pulses++;
    }

    const limitUp = th >= BOOM.LIMIT_MAX && p.dir > 0; // hanya memblokir NAIK
    b.relay.on = p.phase === 'ON' && !limitUp;
    b.relay.dir = p.dir;
    b.sub = limitUp
      ? 'LIMIT ATAS +15°'
      : p.phase === 'ON'
      ? p.dir > 0
        ? 'PULSE NAIK'
        : 'PULSE TURUN'
      : 'SETTLING';
    if (limitUp && !b.limitLogged) {
      b.limitLogged = true;
      this.events.push({
        level: 'log',
        msg: `Batas atas +15,0° tercapai pada sayap ${label(side)}`,
      });
    }
    if (!limitUp) b.limitLogged = false;
  }
}
