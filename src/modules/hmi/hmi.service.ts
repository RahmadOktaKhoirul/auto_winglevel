import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Gpio } from 'onoff';
import { AppConfig } from '../../shared/configuration/configuration';
import { PINS } from '../../shared/constants/pin.constants';
import { RelayDir } from '../boom-leveling/boom-control';
import { Indicators, WorkMode } from './hmi.interface';

const DEBOUNCE_MS = 20;

/**
 * Panel kabin: tombol AUTO/MANUAL, LED RUN/ALARM, buzzer, pantau E-Stop.
 *  - Mode `gpio` : membaca input + menulis LED (debounce 20 ms).
 *  - Mode `sim`  : state diubah lewat REST (untuk development di PC).
 *
 * ⚠ E-Stop: kontak NC — PEMUTUSAN KOIL TERJADI DI SIRKUIT HARDWARE.
 *   GPIO di sini hanya memantau statusnya.
 */
@Injectable()
export class HmiService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HmiService.name);
  private readonly cfg: AppConfig;
  private mode: 'sim' | 'gpio' = 'sim';

  private modeState: WorkMode = 'AUTO';
  private held: Record<'L' | 'R', RelayDir> = { L: 0, R: 0 };
  private estop = false;
  private indicators: Indicators = { run: false, alarm: false };

  private inputs: Partial<Record<'auto' | 'manual' | 'estop', Gpio>> = {};
  private outputs: Partial<Record<'run' | 'alarm' | 'buzzer', Gpio>> = {};
  private pollTimer: NodeJS.Timeout | null = null;

  // debounce state
  private raw: Record<string, number> = {};
  private stable: Record<string, number> = {};
  private changedAt: Record<string, number> = {};
  private written: Record<string, number> = {};

  constructor(config: ConfigService) {
    this.cfg = (config.get<AppConfig>('app') || {}) as AppConfig;
  }

  onModuleInit(): void {
    if (this.cfg.hmiMode === 'gpio') {
      try {
        this.inputs = {
          auto: new Gpio(PINS.BTN_AUTO, 'in', 'both'),
          manual: new Gpio(PINS.BTN_MANUAL, 'in', 'both'),
          estop: new Gpio(PINS.ESTOP, 'in', 'both'),
        };
        this.outputs = {
          run: new Gpio(PINS.LED_RUN, 'out'),
          alarm: new Gpio(PINS.LED_ALARM, 'out'),
          buzzer: new Gpio(PINS.BUZZER, 'out'),
        };
        this.mode = 'gpio';
        this.logger.log(
          `HMI GPIO: AUTO=${PINS.BTN_AUTO} MANUAL=${PINS.BTN_MANUAL} ` +
            `ESTOP=${PINS.ESTOP} RUN=${PINS.LED_RUN} ALARM=${PINS.LED_ALARM}`,
        );
      } catch (e) {
        this.mode = 'sim';
        this.logger.error(`GPIO HMI tidak tersedia (${e}) → mode sim`);
      }
    } else {
      this.mode = 'sim';
      this.logger.log('HMI mode: SIM ( kontrol lewat REST /api/* )');
    }

    this.pollTimer = setInterval(() => this.poll(), 20);
    this.pollTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    for (const g of [...Object.values(this.inputs), ...Object.values(this.outputs)]) {
      try {
        g?.unexport();
      } catch {
        /* abaikan */
      }
    }
  }

  // ---- state (dipakai controller & REST) -----------------------------
  getMode(): WorkMode {
    return this.modeState;
  }
  setMode(m: WorkMode): void {
    if (m !== 'AUTO' && m !== 'MANUAL') return;
    if (this.modeState !== m) {
      this.modeState = m;
      this.held = { L: 0, R: 0 };
      this.logger.log(`Mode diubah ke ${m} (oleh operator/API)`);
    }
  }
  getHeld(side: 'L' | 'R'): RelayDir {
    return this.held[side];
  }
  setHeld(side: 'L' | 'R', dir: RelayDir): void {
    if (side !== 'L' && side !== 'R') return;
    if (dir !== -1 && dir !== 0 && dir !== 1) return;
    if (this.modeState !== 'MANUAL') this.setMode('MANUAL'); // menahan tuas = tarik tuas
    this.held[side] = dir;
  }
  isEstop(): boolean {
    return this.estop;
  }
  setEstop(v: boolean): void {
    if (this.estop !== v) {
      this.estop = v;
      this.logger.warn(v ? 'E-STOP ditekan (via API)' : 'E-STOP dilepas');
    }
  }
  setIndicators(ind: Indicators): void {
    this.indicators = ind;
    this.writeLed('run', ind.run);
    this.writeLed('alarm', ind.alarm);
  }
  getIndicators(): Indicators {
    return { ...this.indicators };
  }
  getModeState(): { mode: WorkMode; estop: boolean; held: Record<string, RelayDir> } {
    return { mode: this.modeState, estop: this.estop, held: { ...this.held } };
  }

  // ---- pembacaan GPIO ------------------------------------------------
  private poll(): void {
    if (this.mode !== 'gpio') return;
    try {
      const now = Date.now();

      // tombol (aktif LOW)
      if (this.step('auto', this.read(this.inputs.auto), now)) {
        this.setMode('AUTO');
      }
      if (this.step('manual', this.read(this.inputs.manual), now)) {
        this.setMode('MANUAL');
      }
      // E-Stop (NC): level aktif sesuai konstanta wiring
      const est = this.step(
        'estop',
        this.read(this.inputs.estop),
        now,
      );
      if (est) {
        const active = this.stable.estop === PINS.ESTOP_ACTIVE_LEVEL;
        this.setEstop(active);
      }
    } catch (e) {
      this.logger.error(`Poll HMI gagal: ${e}`);
    }
  }

  private read(g?: Gpio): number {
    if (!g) return 0;
    try {
      return g.readSync();
    } catch {
      return 0;
    }
  }

  /** Debounce: nilai baru harus stabil ≥20 ms sebelum diterima. */
  private step(key: string, value: number, now: number): boolean {
    if (this.raw[key] !== value) {
      this.raw[key] = value;
      this.changedAt[key] = now;
      return false;
    }
    if (
      this.stable[key] !== value &&
      now - (this.changedAt[key] ?? 0) >= DEBOUNCE_MS
    ) {
      this.stable[key] = value;
      return true;
    }
    return false;
  }

  private writeLed(key: 'run' | 'alarm', on: boolean): void {
    if (this.mode !== 'gpio') return;
    const g = this.outputs[key];
    if (!g) return;
    const level = on ? 1 : 0;
    if (this.written[key] === level) return;
    this.written[key] = level;
    try {
      g.writeSync(level);
    } catch (e) {
      this.logger.error(`Gagal menulis LED ${key}: ${e}`);
    }
  }
}
