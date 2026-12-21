import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../shared/configuration/configuration';
import {
  BOOM,
  ProfileName,
  PROFILES,
} from '../../shared/constants/boom.constants';
import {
  SENSOR_ADDR,
  SENSOR_KEYS,
  SENSOR_LABEL,
} from '../../shared/constants/sensor.constants';
import { ActuatorService } from '../actuator/actuator.service';
import { BoomLevelingService } from '../boom-leveling/boom-leveling.service';
import { HmiService } from '../hmi/hmi.service';
import { InclinometerService } from '../inclinometer/inclinometer.service';
import { MqttService } from '../mqtt/mqtt.service';
import { TelemetryService } from './telemetry.service';

/**
 * API untuk dashboard (Next.js) & operator.
 *  GET  /api/state        — status lengkap (state machine, HMI, MQTT, frame terakhir)
 *  GET  /api/sensors      — snapshot sensor TERBARU + umur data (dipoll halaman /dashboard tiap 1 dtk)
 *  GET  /api/telemetry    — riwayat ring (default 100)
 *  GET  /api/alarms       — riwayat alarm
 *  POST /api/mode         — {mode:"AUTO"|"MANUAL"}
 *  POST /api/manual       — {side:"L"|"R", dir:-1|0|1}
 *  POST /api/estop        — {active:true|false}  (simulasi tekan E-Stop)
 *  POST /api/profile      — {profile:"instan"|"standar"}
 */
@Controller('api')
export class TelemetryController {
  private readonly cfg: AppConfig;

  constructor(
    private readonly telemetry: TelemetryService,
    private readonly leveling: BoomLevelingService,
    private readonly hmi: HmiService,
    private readonly mqtt: MqttService,
    private readonly inclinometer: InclinometerService,
    private readonly actuator: ActuatorService,
    config: ConfigService,
  ) {
    this.cfg = (config.get<AppConfig>('app') || {}) as AppConfig;
  }

  @Get('state')
  getState() {
    return {
      leveling: this.leveling.getState(),
      hmi: this.hmi.getModeState(),
      indicators: this.hmi.getIndicators(),
      mqtt: this.mqtt.getStatus(),
      latest: this.telemetry.latest(),
      ts: Date.now(),
    };
  }

  /**
   * Snapshot nilai sensor paling segar (bukan ring buffer 500 ms) + umur tiap frame.
   * `stale` = ada sensor tanpa frame dalam 250 ms (BOOM.RS485_TIMEOUT) atau belum pernah valid.
   * Dipoll halaman /dashboard tiap 1 detik — tidak menyentuh loop kontrol 20 ms.
   */
  @Get('sensors')
  getSensors() {
    const now = Date.now();
    const snap = this.inclinometer.getSnapshot();
    const leveling = this.leveling.getState();
    const hmi = this.hmi.getModeState();

    const sensors = SENSOR_KEYS.map((key) => {
      const last = snap.lastFrame[key];
      const ageMs = last > 0 ? now - last : null;
      return {
        key,
        addr: `0x${SENSOR_ADDR[key].toString(16)}`,
        label: SENSOR_LABEL[key],
        deg: snap.theta[key],
        ageMs,
        stale:
          snap.theta[key] === null ||
          ageMs === null ||
          ageMs > BOOM.RS485_TIMEOUT,
      };
    });

    return {
      t: now,
      serialMode: snap.mode,
      scenario: this.cfg.scenario,
      pollMs: this.cfg.pollMs,
      connected: snap.connected,
      sensors,
      stale: sensors.some((s) => s.stale),
      control: {
        state: leveling.state,
        mode: hmi.mode,
        estop: hmi.estop,
        profile: leveling.profile,
        subs: leveling.subs,
        alarms: leveling.alarms,
        crcErrors: snap.crcErrors,
      },
      relay: this.actuator.getStates(),
      // batas logika kontrol — dipakai panel panduan di /dashboard
      // (sumber angka yang sama dengan boom-control.ts, bukan salinan manual)
      limits: {
        target: BOOM.TARGET,
        deadband: BOOM.DEADBAND,
        limitMin: BOOM.LIMIT_MIN,
        limitMax: BOOM.LIMIT_MAX,
        emerResume: BOOM.EMER_RESUME,
        strokeMax: BOOM.STROKE_MAX,
        rodRateDegS: PROFILES[this.cfg.profile || 'instan'].rodRateDegS,
      },
    };
  }

  @Get('telemetry')
  getTelemetry(@Query('limit') limit?: string) {
    return this.telemetry.history(limit ? parseInt(limit, 10) : 100);
  }

  @Get('alarms')
  getAlarms(@Query('limit') limit?: string) {
    return this.telemetry.listAlarms(limit ? parseInt(limit, 10) : 100);
  }

  @Post('mode')
  setMode(@Body() body: { mode?: string }) {
    if (body?.mode !== 'AUTO' && body?.mode !== 'MANUAL') {
      return { ok: false, error: 'mode harus AUTO atau MANUAL' };
    }
    this.hmi.setMode(body.mode);
    return { ok: true, ...this.hmi.getModeState() };
  }

  @Post('manual')
  setManual(@Body() body: { side?: string; dir?: number }) {
    const side = body?.side === 'R' ? 'R' : 'L';
    const dir = body?.dir === -1 || body?.dir === 1 ? body.dir : 0;
    this.hmi.setHeld(side, dir);
    return { ok: true, ...this.hmi.getModeState() };
  }

  @Post('estop')
  setEstop(@Body() body: { active?: boolean }) {
    this.hmi.setEstop(!!body?.active);
    return { ok: true, estop: this.hmi.isEstop() };
  }

  @Post('profile')
  setProfile(@Body() body: { profile?: string }) {
    if (body?.profile !== 'instan' && body?.profile !== 'standar') {
      return { ok: false, error: 'profile harus instan atau standar' };
    }
    this.leveling.setProfile(body.profile as ProfileName);
    return { ok: true, profile: this.leveling.getState().profile };
  }
}
