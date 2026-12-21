import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import ModbusRTU from 'modbus-serial';
import { AppConfig } from '../../shared/configuration/configuration';
import { PROFILES } from '../../shared/constants/boom.constants';
import {
  SENSOR,
  SENSOR_ADDR,
  SENSOR_KEYS,
  SensorKey,
} from '../../shared/constants/sensor.constants';
import { decodeAngleRegs, withTimeout } from '../../utils/modbus';
import { ActuatorService } from '../actuator/actuator.service';
import { InclinometerSnapshot } from './inclinometer.interface';

/**
 * Pembaca 3 sensor WitMotion SINDT-RS485 (0x50 sasis, 0x51 kiri, 0x52 kanan).
 *
 * Dua mode:
 *  - `rs485` : Modbus RTU nyata di /dev/serial0 (reconnect otomatis tiap 5 dtk).
 *              Bila port gagal dibuka / frame gagal → lastFrame tidak diperbarui,
 *              sehingga controller otomatis masuk SAFE_HOLD (>250 ms) — AMAN.
 *  - `sim`   : tanpa hardware — mini-plant tertutup (chassis sesuai SCENARIO,
 *              sayap mengikuti perintah relay dari ActuatorService).
 *              Dipakai untuk demo/development di PC.
 */
@Injectable()
export class InclinometerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InclinometerService.name);
  private readonly cfg: AppConfig;
  private mode: 'sim' | 'rs485' = 'sim';
  private client: ModbusRTU | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private opening = false; // cegah openSerial dipanggil bersamaan
  private polling = false;
  private axisIndex = 0; // 0=X, 1=Y, 2=Z (roll sumbu sesuai pemasangan)

  private snap: InclinometerSnapshot = {
    theta: { c: null, l: null, r: null },
    lastFrame: { c: 0, l: 0, r: 0 },
    crcErrors: 0,
    mode: 'sim',
    connected: false,
  };

  /** State mini-plant (mode sim) */
  private plant = { s: 0, t: 0, hL: 0, hR: 0 };

  constructor(
    config: ConfigService,
    private readonly actuator: ActuatorService,
  ) {
    this.cfg = (config.get<AppConfig>('app') || {}) as AppConfig;
    this.axisIndex = parseInt(process.env.SENSOR_AXIS_INDEX || '0', 10);
  }

  onModuleInit(): void {
    this.mode = this.cfg.serialMode === 'rs485' ? 'rs485' : 'sim';
    this.snap.mode = this.mode;

    if (this.mode === 'rs485') {
      this.logger.log(
        `Inclinometer RS485: ${this.cfg.serialPort} @ ${this.cfg.serialBaud} ` +
          `alamat 0x50/0x51/0x52 · poll ${this.cfg.pollMs} ms`,
      );
      void this.openSerial();
    } else {
      this.logger.log(
        `Inclinometer mode SIM (skenario: ${this.cfg.scenario || 'wave'})`,
      );
      this.snap.connected = true;
    }

    this.pollTimer = setInterval(() => void this.poll(), this.cfg.pollMs);
    this.pollTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try {
      void this.client?.close?.();
    } catch {
      /* abaikan */
    }
  }

  getSnapshot(): InclinometerSnapshot {
    return {
      theta: { ...this.snap.theta },
      lastFrame: { ...this.snap.lastFrame },
      crcErrors: this.snap.crcErrors,
      mode: this.snap.mode,
      connected: this.snap.connected,
    };
  }

  // ------------------------------------------------------------------
  //  RS485
  // ------------------------------------------------------------------
  private async openSerial(): Promise<void> {
    if (this.client || this.opening) return; // sudah terbuka / sedang dibuka
    if (this.reconnectTimer) return; // sedang mencoba
    this.opening = true;
    try {
      const client = new ModbusRTU();
      await new Promise<void>((resolve, reject) => {
        const cb = (err?: Error) => (err ? reject(err) : resolve());
        const maybe: unknown = (
          client as unknown as {
            connectRTUBuffered: (
              p: string,
              o: object,
              cb: (e?: Error) => void,
            ) => unknown;
          }
        ).connectRTUBuffered(
          this.cfg.serialPort,
          { baudRate: this.cfg.serialBaud },
          cb,
        );
        if (maybe && typeof (maybe as Promise<void>).then === 'function') {
          (maybe as Promise<void>).then(() => resolve(), reject);
        }
      });
      this.client = client;
      this.snap.connected = true;
      this.logger.log(`Port serial terbuka: ${this.cfg.serialPort}`);
    } catch (e) {
      this.client = null;
      this.snap.connected = false;
      this.logger.error(
        `Gagal membuka ${this.cfg.serialPort}: ${e} — coba lagi dalam 5 dtk`,
      );
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        void this.openSerial();
      }, 5000);
      this.reconnectTimer.unref?.();
    } finally {
      this.opening = false;
    }
  }

  private async pollRs485(): Promise<void> {
    if (!this.client) {
      if (!this.reconnectTimer) void this.openSerial();
      return;
    }
    let anyOk = false;
    for (const key of SENSOR_KEYS) {
      try {
        (this.client as unknown as { setID: (id: number) => void }).setID(
          SENSOR_ADDR[key],
        );
        const res = await withTimeout(
          this.client.readHoldingRegisters(
            SENSOR.REGISTER_START,
            SENSOR.REGISTER_COUNT,
          ),
          SENSOR.READ_TIMEOUT_MS,
          `sensor ${SENSOR_ADDR[key].toString(16)}`,
        );
        const regs: number[] =
          (res as unknown as { data?: number[] }).data ?? [];
        if (regs.length < SENSOR.REGISTER_COUNT) {
          this.snap.crcErrors++;
          continue;
        }
        // Register0x3D..0x3F = sudut X/Y/Z (int16 x180/32768) — dokumentasi WT901C-485
        const angles = decodeAngleRegs(regs);
        const value = angles[this.axisIndex] ?? angles[0];
        if (!isFinite(value) || Math.abs(value) > SENSOR.VALID_RANGE_DEG) {
          this.snap.crcErrors++; // nilai tidak masuk akal → bukan frame valid
          continue;
        }
        this.snap.theta[key] = value;
        this.snap.lastFrame[key] = Date.now();
        anyOk = true;
      } catch {
        this.snap.crcErrors++;
      }
    }
    this.snap.connected = anyOk;
    if (anyOk) this.snap.connected = true;
  }

  // ------------------------------------------------------------------
  //  SIM (mini-plant tertutup untuk PC tanpa hardware)
  // ------------------------------------------------------------------
  private updatePlant(dtMs: number): void {
    const dt = dtMs / 1000;
    this.plant.s += 0.9 * dt; // maju 0,9 m/s
    this.plant.t += dt;

    const tc = chassisAngle(this.cfg.scenario || 'wave', this.plant.s);
    const profile = PROFILES[this.cfg.profile || 'instan'];
    const relay = this.actuator.getStates();

    if (relay.L.on) this.plant.hL += relay.L.dir * profile.rodRateDegS * dt;
    if (relay.R.on) this.plant.hR += relay.R.dir * profile.rodRateDegS * dt;
    this.plant.hL = Math.max(-14, Math.min(14, this.plant.hL));
    this.plant.hR = Math.max(-14, Math.min(14, this.plant.hR));

    const vib =
      0.05 * Math.sin(2 * Math.PI * 6.5 * this.plant.t) +
      0.03 * Math.sin(2 * Math.PI * 1.7 * this.plant.t + 1.1);

    const now = Date.now();
    this.snap.theta = {
      c: tc + vib,
      l: tc + this.plant.hL + vib * 0.8,
      r: -tc + this.plant.hR + vib * 0.8,
    };
    this.snap.lastFrame = { c: now, l: now, r: now };
    this.snap.connected = true;
  }

  private async poll(): Promise<void> {
    if (this.polling) return; // jangan tumpang tindih
    this.polling = true;
    try {
      if (this.mode === 'sim') this.updatePlant(this.cfg.pollMs);
      else await this.pollRs485();
    } catch (e) {
      this.logger.error(`Poll gagal: ${e}`);
    } finally {
      this.polling = false;
    }
  }
}

/**
 * Sudut sasis (konvensi sensor, derajat) untuk tiap skenario.
 * Rumus diadaptasi dari `simulasi/sim.js` (groundAt → roll sasis).
 */
export function chassisAngle(scenario: string, s: number): number {
  const wrap = (p: number, n: number) => ((p % n) + n) % n;
  const smooth = (t: number) => {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  };
  switch (scenario) {
    case 'furrow': {
      const p = wrap(s, 16);
      const g = Math.exp(-Math.pow((p - 4) / 1.6, 2));
      return -4.05 * g; // alur roda kiri: sasis ≈ -4°
    }
    case 'mound': {
      const p = wrap(s, 30);
      let lvl = 0;
      if (p > 6) lvl = smooth((p - 6) / 0.12); // naik mendadak
      if (p > 10) lvl = 1 - smooth((p - 10) / 4); // turun landai
      if (p > 14) lvl = 0;
      return 11.8 * lvl; // tepi galikan: sasis ≈ +11,8°
    }
    case 'wave':
      return 6 * Math.sin(0.55 * s) + 3 * Math.sin(0.23 * s + 1.7);
    case 'flat':
    default:
      return 0.6 * Math.sin(0.7 * s);
  }
}
