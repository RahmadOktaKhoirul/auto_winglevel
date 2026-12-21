import { registerAs } from '@nestjs/config';
import { ProfileName } from '../constants/boom.constants';

export interface AppConfig {
  port: number;
  serialMode: 'sim' | 'rs485';
  serialPort: string;
  serialBaud: number;
  pollMs: number;
  actuatorMode: 'sim' | 'gpio';
  relayActiveHigh: boolean;
  hmiMode: 'sim' | 'gpio';
  mqttEnabled: boolean;
  mqttUrl: string;
  telemetryMs: number;
  profile: ProfileName;
  scenario: string;
}

export default registerAs(
  'app',
  (): AppConfig => ({
    port: parseInt(process.env.PORT || '3001', 10),
    serialMode: (process.env.SERIAL_MODE || 'sim') as 'sim' | 'rs485',
    serialPort: process.env.SERIAL_PORT || '/dev/serial0',
    serialBaud: parseInt(process.env.SERIAL_BAUD || '38400', 10),
    pollMs: parseInt(process.env.POLL_MS || '10', 10),
    actuatorMode: (process.env.ACTUATOR_MODE || 'sim') as 'sim' | 'gpio',
    relayActiveHigh: (process.env.RELAY_ACTIVE_HIGH ?? 'true') === 'true',
    hmiMode: (process.env.HMI_MODE || 'sim') as 'sim' | 'gpio',
    mqttEnabled: (process.env.MQTT_ENABLED ?? 'false') === 'true',
    mqttUrl: process.env.MQTT_URL || 'mqtt://localhost:1883',
    telemetryMs: parseInt(process.env.MQTT_TELEMETRY_MS || '500', 10),
    profile: (process.env.PROFILE || 'instan') as ProfileName,
    scenario: process.env.SCENARIO || 'wave',
  }),
);
