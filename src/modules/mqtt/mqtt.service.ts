import { Global, Injectable, Logger, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { connect, MqttClient } from 'mqtt';
import { AppConfig } from '../../shared/configuration/configuration';

export type MqttHandler = (payload: unknown) => void;

/**
 * Lapisan MQTT (Layer 3 dokumen): publish telemetry/status, subscribe perintah.
 *  - `MQTT_ENABLED=false` → service tetap jalan, publish dibuang (mode PC).
 *  - LWT: `boom/status` = "offline" bila koneksi putus.
 *  - Reconnect otomatis tiap 3 dtk.
 */
@Injectable()
export class MqttService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  private readonly cfg: AppConfig;
  private client: MqttClient | null = null;
  private connected = false;
  private dropped = 0;
  private published = 0;
  private readonly subs: Array<{ topic: string; handler: MqttHandler }> = [];

  constructor(config: ConfigService) {
    this.cfg = (config.get<AppConfig>('app') || {}) as AppConfig;
  }

  onModuleInit(): void {
    if (!this.cfg.mqttEnabled) {
      this.logger.log('MQTT dinonaktifkan (MQTT_ENABLED=false) — mode lokal.');
      return;
    }
    try {
      this.client = connect(this.cfg.mqttUrl, {
        reconnectPeriod: 3000,
        connectTimeout: 4000,
        will: {
          topic: 'boom/status',
          payload: 'offline',
          qos: 0,
          retain: true,
        },
      });
      this.client.on('connect', () => {
        this.connected = true;
        this.logger.log(`MQTT terhubung: ${this.cfg.mqttUrl}`);
        this.client?.publish('boom/status', 'online', { qos: 0, retain: true });
        for (const s of this.subs) this.client?.subscribe(s.topic);
      });
      this.client.on('error', (e) => {
        this.logger.error(`MQTT error: ${e.message}`);
      });
      this.client.on('close', () => {
        this.connected = false;
      });
      this.client.on('message', (topic, buf) => {
        let payload: unknown = buf.toString();
        try {
          payload = JSON.parse(buf.toString());
        } catch {
          /* string biasa */
        }
        for (const s of this.subs) {
          if (s.topic === topic) s.handler(payload);
        }
      });
    } catch (e) {
      this.logger.error(`Gagal inisialisasi MQTT: ${e}`);
    }
  }

  onModuleDestroy(): void {
    try {
      this.client?.end(true);
    } catch {
      /* abaikan */
    }
  }

  publish(topic: string, payload: unknown): void {
    if (!this.cfg.mqttEnabled || !this.client || !this.connected) {
      this.dropped++;
      return;
    }
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    this.client.publish(topic, data, { qos: 0 }, (err) => {
      if (err) this.dropped++;
      else this.published++;
    });
  }

  subscribe(topic: string, handler: MqttHandler): void {
    this.subs.push({ topic, handler });
    if (this.connected) this.client?.subscribe(topic);
  }

  getStatus(): { enabled: boolean; connected: boolean; published: number; dropped: number } {
    return {
      enabled: !!this.cfg.mqttEnabled,
      connected: this.connected,
      published: this.published,
      dropped: this.dropped,
    };
  }
}

@Global()
@Module({
  providers: [MqttService],
  exports: [MqttService],
})
export class MqttModule {}
