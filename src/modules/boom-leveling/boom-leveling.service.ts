import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MqttService } from '../mqtt/mqtt.service';
import { AppConfig } from '../../shared/configuration/configuration';
import { BOOM, ProfileName, PROFILES } from '../../shared/constants/boom.constants';
import { TickScheduler } from '../../utils/scheduler';
import { ActuatorService } from '../actuator/actuator.service';
import { HmiService } from '../hmi/hmi.service';
import { InclinometerService } from '../inclinometer/inclinometer.service';
import { TelemetryFrame, TelemetryService } from '../telemetry/telemetry.service';
import { BoomController, ControlInput, SystemState } from './boom-control';

/**
 * Orkestrasi loop kontrol 20 ms:
 *   snapshot sensor → BoomController (state machine) → relay (ActuatorService)
 *   → HMI/LED → telemetri (throttled) → MQTT.
 *
 * Jaminan: loop ini TIDAK melakukan I/O jaringan/disk (MQTT & DB diservice lain),
 * dan ActuatorService punya watchdog 100 ms yang mematikan relay bila loop berhenti.
 */
@Injectable()
export class BoomLevelingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BoomLevelingService.name);
  private readonly cfg: AppConfig;
  private controller: BoomController;
  private scheduler: TickScheduler | null = null;
  private telemetryAcc = 0;
  private started = 0;

  constructor(
    private readonly inclinometer: InclinometerService,
    private readonly actuator: ActuatorService,
    private readonly hmi: HmiService,
    private readonly mqtt: MqttService,
    private readonly telemetry: TelemetryService,
    config: ConfigService,
  ) {
    this.cfg = (config.get<AppConfig>('app') || {}) as AppConfig;
    const profile: ProfileName = this.cfg.profile || 'instan';
    this.controller = new BoomController(profile);
    this.actuator.setDeadtime(PROFILES[profile].valveDeadtimeMs);
  }

  onModuleInit(): void {
    this.scheduler = new TickScheduler(BOOM.CONTROL_TICK, (dt) => this.tick(dt));
    this.scheduler.start();
    this.started = Date.now();
    this.logger.log(
      `Loop kontrol aktif: tick ${BOOM.CONTROL_TICK} ms · profil ` +
        `${this.controller.profileName.toUpperCase()} · mode ` +
        `${this.inclinometer.getSnapshot().mode.toUpperCase()}`,
    );
  }

  onModuleDestroy(): void {
    this.scheduler?.stop();
    this.actuator.allOff('shutdown');
  }

  getState(): {
    state: SystemState;
    profile: ProfileName;
    alarms: number;
    uptimeMs: number;
    tick: ReturnType<TickScheduler['getStats']>;
    subs: { L: string; R: string };
  } {
    return {
      state: this.controller.state,
      profile: this.controller.profileName,
      alarms: this.alarmsTotal(),
      uptimeMs: Date.now() - this.started,
      tick: this.scheduler?.getStats() ?? { ticks: 0, jitterMaxMs: 0, jitterAvgMs: 0, overruns: 0 },
      subs: { L: this.controller.L.sub, R: this.controller.R.sub },
    };
  }

  setProfile(name: ProfileName): void {
    if (!PROFILES[name] || name === this.controller.profileName) return;
    this.controller = new BoomController(name);
    this.actuator.setDeadtime(PROFILES[name].valveDeadtimeMs);
    this.telemetryAcc = 0;
    this.logger.log(`Profil respon diubah → ${name.toUpperCase()}`);
  }

  private alarmsTotal(): number {
    return this.controller.alarms;
  }

  private tick(dt: number): void {
    const snap = this.inclinometer.getSnapshot();
    const now = Date.now();
    const fresh = (k: 'c' | 'l' | 'r') =>
      now - snap.lastFrame[k] <= BOOM.RS485_TIMEOUT;

    const input: ControlInput = {
      mode: this.hmi.getMode(),
      estop: this.hmi.isEstop(),
      thetaC: fresh('c') ? snap.theta.c : null,
      thetaL: fresh('l') ? snap.theta.l : null,
      thetaR: fresh('r') ? snap.theta.r : null,
      heldL: this.hmi.getHeld('L'),
      heldR: this.hmi.getHeld('R'),
    };

    this.controller.tick(dt, input);

    // aktuator (interlock + dead-time + watchdog ada di dalamnya)
    this.actuator.apply(this.controller.getRelayCmds(), now);

    // LED HMI
    const st = this.controller.state;
    this.hmi.setIndicators({
      run: st === 'AUTO_MONITORING' || st === 'MANUAL',
      alarm: st === 'SAFE_HOLD' || this.controller.L.emerg || this.controller.R.emerg,
    });

    // event → log + alarm
    for (const ev of this.controller.drainEvents()) {
      if (ev.level === 'alarm') {
        this.logger.warn(ev.msg);
        this.telemetry.addAlarm(ev.msg);
      } else {
        this.logger.log(ev.msg);
      }
    }

    // telemetri (throttled) + MQTT
    this.telemetryAcc += dt;
    if (this.telemetryAcc >= (this.cfg.telemetryMs || 500)) {
      this.telemetryAcc = 0;
      const frame: TelemetryFrame = {
        t: now,
        state: this.controller.state,
        mode: this.hmi.getMode(),
        profile: this.controller.profileName,
        theta: { ...snap.theta },
        h: { L: this.controller.L.sub, R: this.controller.R.sub },
        relay: this.actuator.getStates(),
        alarms: this.controller.alarms,
        crcErrors: snap.crcErrors,
        tick: this.scheduler?.getStats(),
      };
      this.telemetry.push(frame);
      this.mqtt.publish('boom/telemetry', frame);
    }
  }
}
