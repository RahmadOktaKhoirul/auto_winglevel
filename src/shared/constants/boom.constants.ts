/**
 * Parameter logika Automatic Boom Leveling.
 * ⚠ SEMUA angka di sini adalah salinan langsung dari `simulasi/sim.js`
 * (terverifikasi lewat `node simulasi/_headless_test.js`).
 * Jangan mengubah tanpa mengubah simulasi terlebih dahulu.
 */
export const BOOM = {
  TARGET: 0.0, // sudut kerja target (derajat)
  DEADBAND: 1.2, // zona toleransi ±1,2° (anti-hunting)
  LIMIT_MIN: -8.0, // batas bawah -> pemicu EMERGENCY_LIFT
  LIMIT_MAX: 15.0, // batas atas (cegah over-stroke)
  EMER_RESUME: -5.0, // keluar emergency lift
  PULSE_ON: 120, // ms — profil standar (dokumen)
  PULSE_OFF: 200, // ms — profil standar (dokumen)
  RS485_TIMEOUT: 250, // ms — tanpa frame -> SAFE_HOLD
  BOOT_STABILIZE: 1000, // ms — BOOT & STABILIZE (Kalman)
  CONTROL_TICK: 20, // ms — siklus state machine (100 Hz)
  RELAY_WATCHDOG: 100, // ms — loop mati -> semua relay OFF
  VALVE_DEADTIME: 40, // ms — dead-time katup saat ganti arah
  STROKE_MAX: 14.0, // derajat — batas mekanis stroke rod (setara)
} as const;

export type ProfileName = 'standar' | 'instan';

export interface BoomProfile {
  readonly name: ProfileName;
  readonly pulseOnMs: number;
  readonly pulseOffMs: number;
  readonly rodRateDegS: number;
  readonly emergencyRateDegS: number;
  readonly valveDeadtimeMs: number;
}

/** Profil respon — STANDAR = parameter dokumen, INSTAN = nol delay (dari simulasi). */
export const PROFILES: Record<ProfileName, BoomProfile> = {
  standar: {
    name: 'standar',
    pulseOnMs: 120,
    pulseOffMs: 200,
    rodRateDegS: 14,
    emergencyRateDegS: 16,
    valveDeadtimeMs: 40,
  },
  instan: {
    name: 'instan',
    pulseOnMs: 60,
    pulseOffMs: 10,
    rodRateDegS: 100,
    emergencyRateDegS: 140,
    valveDeadtimeMs: 5,
  },
};
