import { SensorKey } from '../../shared/constants/sensor.constants';

export interface InclinometerSnapshot {
  /** Sudut terukur (derajat); null = belum ada pembacaan valid. */
  theta: Record<SensorKey, number | null>;
  /** Waktu frame terakhir per sensor (epoch ms) — dasar timeout 250 ms. */
  lastFrame: Record<SensorKey, number>;
  crcErrors: number;
  mode: 'sim' | 'rs485';
  connected: boolean;
}
