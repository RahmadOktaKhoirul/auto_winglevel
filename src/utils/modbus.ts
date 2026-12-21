/**
 * Util Modbus RTU: CRC16, frame baca, dekode sudut sesuai dokumentasi
 * WitMotion WT901C-485 (Config/ConfigurationSpace/RegEditor/WT901C-485.xml).
 */

/** CRC16 Modbus (poly 0xA001, init 0xFFFF). */
export function crc16(data: Buffer | number[]): number {
  let crc = 0xffff;
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x0001 ? (crc >> 1) ^ 0xa001 : crc >> 1;
    }
  }
  return crc & 0xffff;
}

/** Frame request: [addr][func][start_hi][start_lo][cnt_hi][cnt_lo][crc_lo][crc_hi] */
export function buildReadFrame(
  addr: number,
  start: number,
  count: number,
  func = 3,
): Buffer {
  const body = Buffer.from([
    addr,
    func,
    (start >> 8) & 0xff,
    start & 0xff,
    (count >> 8) & 0xff,
    count & 0xff,
  ]);
  const crc = crc16(body);
  return Buffer.concat([body, Buffer.from([crc & 0xff, (crc >> 8) & 0xff])]);
}

/** Register unsigned16 → signed int16. */
export function toSigned16(v: number): number {
  return v & 0x8000 ? v - 0x10000 : v;
}

/**
 * Dekode sudut X/Y/Z dari register 0x3D..0x3F (int16 × 180/32768 derajat).
 * Sumber: RegEditor/WT901C-485.xml
 *   <addr>3d</addr><name>角度x</name><CsScript>x * 180.0 / 32768.0</CsScript>
 * ⚠ 0x3A adalah magnet X — BUKAN sudut (dugaan lama salah).
 */
export function decodeAngleRegs(regs: number[]): [number, number, number] {
  const s = 180 / 32768;
  const g = (i: number) => toSigned16(regs[i] ?? 0) * s;
  return [g(0), g(1), g(2)];
}

/** Suhu dari register 0x40 (int16 / 100 °C). */
export function decodeTemp(reg: number): number {
  return toSigned16(reg) / 100;
}

/** Timeout helper — bacaan Modbus yang menggantung tidak boleh memblokir loop. */
export function withTimeout<T>(p: Promise<T>, ms: number, label = 'modbus'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label}: timeout ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
