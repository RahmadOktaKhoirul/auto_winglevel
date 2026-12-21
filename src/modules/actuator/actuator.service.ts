import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Gpio } from 'onoff';
import { AppConfig } from '../../shared/configuration/configuration';
import { BOOM } from '../../shared/constants/boom.constants';
import { PINS } from '../../shared/constants/pin.constants';
import { ActuatorStates, CmdMap, SideCmd, SideKey } from './actuator.interface';

/**
 * Driver relay solenoid (4 koil) dengan jaminan keselamatan:
 *  1. INTERLOCK — kedua koil satu sayap selalu mati sebelum arah dinyalakan
 *     (NAIK & TURUN tidak pernah bersamaan, bahkan saat ganti arah).
 *  2. DEAD-TIME — jeda antar arah mengikuti profil aktif (40 ms / 5 ms).
 *  3. WATCHDOG — bila loop kontrol berhenti memanggil apply() > 100 ms,
 *     semua relay dipaksa OFF.
 *  4. BOOT — semua relay OFF saat inisialisasi.
 *
 * Mode: `gpio` (onoff, Raspberry Pi) atau `sim` (PC — state dicatat tanpa pin).
 */
@Injectable()
export class ActuatorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ActuatorService.name);
  private readonly cfg: AppConfig;
  private mode: 'sim' | 'gpio' = 'sim';
  private gpios: Partial<Record<'lu' | 'ld' | 'ru' | 'rd', Gpio>> = {};
  private active: Record<SideKey, 0 | 1 | -1> = { L: 0, R: 0 };
  private pendingSince: Record<SideKey, number> = { L: 0, R: 0 };
  private states: ActuatorStates = {
    L: { on: false, dir: 0 },
    R: { on: false, dir: 0 },
  };
  private deadtimeMs: number = BOOM.VALVE_DEADTIME;
  private clock: () => number = Date.now;
  private lastApply = Date.now();
  private watchdogTimer: NodeJS.Timeout | null = null;

  constructor(private readonly config: ConfigService) {
    this.cfg = (this.config.get<AppConfig>('app') || {}) as AppConfig;
  }

  onModuleInit(): void {
    if (this.cfg.actuatorMode === 'gpio') {
      try {
        // direction 'low'/'high' = output dengan nilai awal (onoff):
        // relay aktif-HIGH → awal LOW (OFF), relay aktif-LOW → awal HIGH (OFF)
        const initial: 'low' | 'high' = this.cfg.relayActiveHigh ? 'low' : 'high';
        this.gpios = {
          lu: new Gpio(PINS.RELAY_L_UP, initial),
          ld: new Gpio(PINS.RELAY_L_DOWN, initial),
          ru: new Gpio(PINS.RELAY_R_UP, initial),
          rd: new Gpio(PINS.RELAY_R_DOWN, initial),
        };
        this.mode = 'gpio';
        this.logger.log(
          `GPIO relay aktif: LU=${PINS.RELAY_L_UP} LD=${PINS.RELAY_L_DOWN} ` +
            `RU=${PINS.RELAY_R_UP} RD=${PINS.RELAY_R_DOWN}`,
        );
      } catch (e) {
        this.mode = 'sim';
        this.gpios = {};
        this.logger.error(`GPIO tidak tersedia (${e}) → jatuh ke mode sim`);
      }
    } else {
      this.mode = 'sim';
      this.logger.log('Actuator mode: SIM (tanpa GPIO)');
    }
    this.allOff('init');
    this.watchdogTimer = setInterval(() => this.checkWatchdog(this.clock()), 50);
    this.watchdogTimer.unref?.();
  }

  /** Untuk pengujian: ganti sumber waktu (default Date.now). */
  setClock(fn: () => number): void {
    this.clock = fn;
  }

  onModuleDestroy(): void {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.allOff('shutdown');
    for (const g of Object.values(this.gpios)) {
      try {
        g?.unexport();
      } catch {
        /* abaikan */
      }
    }
  }

  /** Dipanggil tiap tick kontrol (20 ms). Aman dipanggil berkali-kali. */
  apply(cmds: CmdMap, now?: number): void {
    const t = now ?? this.clock();
    this.lastApply = t;
    for (const side of ['L', 'R'] as SideKey[]) {
      const req: SideCmd = cmds[side];
      const want: 0 | 1 | -1 =
        !req || !req.on || req.dir === 0 ? 0 : req.dir > 0 ? 1 : -1;

      if (want === 0) {
        this.setCoils(side, 0);
        this.pendingSince[side] = 0;
        continue;
      }
      if (this.active[side] === want) continue; // sudah menyala, arah sama

      if (this.active[side] !== 0) {
        // GANTI ARAH: matikan dulu, mulai dead-time
        this.setCoils(side, 0);
        this.pendingSince[side] = t;
        continue;
      }
      if (
        this.pendingSince[side] &&
        t - this.pendingSince[side] < this.deadtimeMs
      ) {
        continue; // masih dalam dead-time
      }
      this.setCoils(side, want);
    }
  }

  /** Matikan semua koil. */
  allOff(reason?: string): void {
    for (const side of ['L', 'R'] as SideKey[]) this.setCoils(side, 0);
    if (reason) this.logger.warn(`Semua relay OFF (${reason})`);
  }

  /** Dipanggil watchdog — uji langsung di spec dengan waktu buatan. */
  checkWatchdog(now: number): void {
    if (now - this.lastApply > BOOM.RELAY_WATCHDOG) {
      if (this.active.L !== 0 || this.active.R !== 0) {
        this.allOff('WATCHDOG: loop kontrol berhenti > 100 ms');
      }
      this.lastApply = now; // cegah log spam
    }
  }

  getStates(): ActuatorStates {
    return {
      L: { ...this.states.L },
      R: { ...this.states.R },
    };
  }

  getMode(): 'sim' | 'gpio' {
    return this.mode;
  }

  setDeadtime(ms: number): void {
    this.deadtimeMs = ms;
  }

  // ------------------------------------------------------------------
  private setCoils(side: SideKey, dir: 0 | 1 | -1): void {
    if (this.active[side] === dir) return;
    // INTERLOCK: selalu matikan kedua koil dulu, baru nyalakan yang diminta
    this.writeCoil(side, 1, false);
    this.writeCoil(side, -1, false);
    if (dir !== 0) this.writeCoil(side, dir, true);
    this.active[side] = dir;
    this.states[side] = { on: dir !== 0, dir };
  }

  private writeCoil(side: SideKey, dir: 1 | -1, on: boolean): void {
    const key =
      side === 'L' ? (dir > 0 ? 'lu' : 'ld') : dir > 0 ? 'ru' : 'rd';
    const g = this.gpios[key];
    if (this.mode !== 'gpio' || !g) return;
    const level = on
      ? this.cfg.relayActiveHigh
        ? 1
        : 0
      : this.cfg.relayActiveHigh
      ? 0
      : 1;
    try {
      g.writeSync(level);
    } catch (e) {
      this.logger.error(`Gagal menulis GPIO ${key}: ${e}`);
    }
  }
}
