import { Global, Injectable, Module } from '@nestjs/common';
import { TickStats } from '../../utils/scheduler';
import { ActuatorStates } from '../actuator/actuator.interface';

export interface TelemetryFrame {
  t: number; // epoch ms
  state: string;
  mode: string;
  profile: string;
  theta: { c: number | null; l: number | null; r: number | null };
  h: { L: string; R: string }; // sub-status per sayap
  relay: ActuatorStates;
  alarms: number;
  crcErrors: number;
  tick?: TickStats;
}

export interface AlarmEntry {
  t: number;
  msg: string;
}

const MAX_FRAMES = 500; // ±4 menit pada interval 500 ms
const MAX_ALARMS = 200;

/**
 * Penyimpanan ringan (in-memory) untuk dashboard & API.
 * Store-and-forward ke database/cloud dapat ditambahkan di sini tanpa
 * menyentuh loop kontrol.
 */
@Injectable()
export class TelemetryService {
  private frames: TelemetryFrame[] = [];
  private alarms: AlarmEntry[] = [];

  push(frame: TelemetryFrame): void {
    this.frames.push(frame);
    if (this.frames.length > MAX_FRAMES) this.frames.shift();
  }

  latest(): TelemetryFrame | null {
    return this.frames.length ? this.frames[this.frames.length - 1] : null;
  }

  history(limit = 100): TelemetryFrame[] {
    return this.frames.slice(-Math.max(1, Math.min(limit, MAX_FRAMES)));
  }

  addAlarm(msg: string): void {
    this.alarms.push({ t: Date.now(), msg });
    if (this.alarms.length > MAX_ALARMS) this.alarms.shift();
  }

  listAlarms(limit = 100): AlarmEntry[] {
    return this.alarms.slice(-Math.max(1, Math.min(limit, MAX_ALARMS)));
  }
}

@Global()
@Module({
  providers: [TelemetryService],
  exports: [TelemetryService],
})
export class TelemetryModule {}
