import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ProfileName } from '../../shared/constants/boom.constants';
import { BoomLevelingService } from '../boom-leveling/boom-leveling.service';
import { HmiService } from '../hmi/hmi.service';
import { MqttService } from '../mqtt/mqtt.service';
import { TelemetryService } from './telemetry.service';

/**
 * API untuk dashboard (Next.js) & operator.
 *  GET  /api/state        — status lengkap (state machine, HMI, MQTT, frame terakhir)
 *  GET  /api/telemetry    — riwayat ring (default 100)
 *  GET  /api/alarms       — riwayat alarm
 *  POST /api/mode         — {mode:"AUTO"|"MANUAL"}
 *  POST /api/manual       — {side:"L"|"R", dir:-1|0|1}
 *  POST /api/estop        — {active:true|false}  (simulasi tekan E-Stop)
 *  POST /api/profile      — {profile:"instan"|"standar"}
 */
@Controller('api')
export class TelemetryController {
  constructor(
    private readonly telemetry: TelemetryService,
    private readonly leveling: BoomLevelingService,
    private readonly hmi: HmiService,
    private readonly mqtt: MqttService,
  ) {}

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
