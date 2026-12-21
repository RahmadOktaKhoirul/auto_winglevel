import { buildReadFrame, crc16, decodeAngleRegs, decodeTemp, toSigned16 } from './modbus';

/**
 * Uji decode berdasarkan dokumentasi resmi WitMotion (WT901C-485):
 *   sudut  = int16 × 180/32768  (register 0x3D..0x3F)
 *   suhu   = int16 / 100        (register 0x40)
 */
describe('utils/modbus', () => {
  it('toSigned16: register negatif terbaca benar', () => {
    expect(toSigned16(0)).toBe(0);
    expect(toSigned16(32767)).toBe(32767);
    expect(toSigned16(32768)).toBe(-32768);
    expect(toSigned16(65535)).toBe(-1);
  });

  it('decodeAngleRegs:0° dan sudut positif', () => {
    const [x, y, z] = decodeAngleRegs([0, 16384, 32768]);
    expect(x).toBeCloseTo(0, 5);
    expect(y).toBeCloseTo(90, 2); // 16384 ×180/32768 =90°
    expect(z).toBeCloseTo(-180, 2); // -32768 → -180°
  });

  it('decodeAngleRegs: sudut negatif (mis. -10°)', () => {
    const raw = Math.round(-10 / (180 / 32768)) & 0xffff; // -1820 →47376
    const [x] = decodeAngleRegs([raw, 0, 0]);
    expect(x).toBeCloseTo(-10, 1);
  });

  it('decodeTemp: skala /100', () => {
    expect(decodeTemp(2534)).toBeCloseTo(25.34, 2);
    expect(decodeTemp(65536 - 50)).toBeCloseTo(-0.5, 2); // -50 → -0.50 °C
  });

  it('crc16: frame contoh dokumentasi Modbus', () => {
    // frame [01 03 00 00 00 01] → CRC840A (contoh standar Modbus)
    const crc = crc16(Buffer.from([0x01, 0x03, 0x00, 0x00, 0x00, 0x01]));
    expect(crc & 0xff).toBe(0x84);
    expect((crc >> 8) & 0xff).toBe(0x0a);
  });

  it('buildReadFrame: memaketkan alamat, fungsi, register & CRC little-endian', () => {
    const f = buildReadFrame(0x50, 0x003d, 3);
    expect(f.length).toBe(8);
    expect(f[0]).toBe(0x50);
    expect(f[1]).toBe(3);
    expect(f[2]).toBe(0x00);
    expect(f[3]).toBe(0x3d);
    expect(f[4]).toBe(0x00);
    expect(f[5]).toBe(0x03);
    const crc = crc16(f.subarray(0, 6));
    expect(f[6]).toBe(crc & 0xff);
    expect(f[7]).toBe((crc >> 8) & 0xff);
  });
});
