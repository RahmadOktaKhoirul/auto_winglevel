/**
 * Konfigurasi bus RS485 & alamat 3 sensor WitMotion SINDT-RS485.
 *
 * PETA REGISTER dari dokumentasi resmi (dibaca dari instalasi software WitMotion):
 *   Explore/Software/Witmotion(...)/Config/
 *     ConfigurationSpace/RegEditor/WT901C-485.xml  (skala per register)
 *     CommandPanel/wt901c-485.xml                  (perintah kalibrasi)
 *   mapping.xml: SINDT-485 -> wt901c-485.xml
 */
export const SENSOR = {
  ADDR_CHASSIS: 0x50, // sasis / chassis (referensi roll unit)
  ADDR_LEFT: 0x51, // sayap kiri
  ADDR_RIGHT: 0x52, // sayap kanan
  FUNCTION_CODE: 3, // Modbus Read Holding Registers

  /** SUDUT X/Y/Z di0x3D..0x3F — int16, skala x 180/32768 derajat. */
  REGISTER_START: 0x3d,
  REGISTER_COUNT: 3,
  ANGLE_SCALE: 180 / 32768,
  /**
   * ⚠ BUKAN0x3A (itu magnet X) dan BUKAN float32 — dulu salah dugaan.
   * Register lain yang relevan tercantum di bawah (untuk diagnostik).
   */
  REG_TEMP: 0x40, // int16 /100 °C
  REG_BAUD: 0x04,
  REG_ADDR: 0x1a,
  REG_BANDWIDTH: 0x1f,
  REG_DIRECTION: 0x23, // arah pemasangan
  REG_ALGORITHM: 0x24,

  /** Perintah (function0x06) — dari CommandPanel/wt901c-485.xml. */
  REG_UNLOCK: 0x69,
  UNLOCK_KEY: 0xb588, // tulis dulu sebelum ubah konfigurasi
  REG_CMD: 0x01,
  CMD_ANGLE_REFERENCE: 0x0008, // ★ kalibrasi nol sudut
  CMD_Z_ZERO: 0x0004,
  CMD_HEIGHT_CAL: 0x0003,
  REG_SAVE: 0x00, // write0 = simpan, write1 = factory reset

  DEFAULT_BAUD: 38400,
  READ_TIMEOUT_MS: 150, // timeout per frame Modbus
  VALID_RANGE_DEG: 30, // |sudut| di luar ini dianggap tidak valid
} as const;

export type SensorKey = 'c' | 'l' | 'r';

export const SENSOR_KEYS: SensorKey[] = ['c', 'l', 'r'];

export const SENSOR_ADDR: Record<SensorKey, number> = {
  c: SENSOR.ADDR_CHASSIS,
  l: SENSOR.ADDR_LEFT,
  r: SENSOR.ADDR_RIGHT,
};

export const SENSOR_LABEL: Record<SensorKey, string> = {
  c: '0x50 sasis',
  l: '0x51 sayap kiri',
  r: '0x52 sayap kanan',
};
