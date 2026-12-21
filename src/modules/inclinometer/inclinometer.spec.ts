import { chassisAngle } from './inclinometer.service';

/**
 * Skenario mini-plant (mode sim) — rumus diadaptasi dari `simulasi/sim.js`
 * (groundAt → roll sasis, konvensi sensor: positif = sasis miring).
 */
describe('chassisAngle (skenario simulasi)', () => {
  it('flat: tetap kecil (|θ| < 1,5°)', () => {
    for (let s = 0; s < 40; s += 0.5) {
      expect(Math.abs(chassisAngle('flat', s))).toBeLessThan(1.5);
    }
  });

  it('furrow: mencapai sekitar -4° (alur roda kiri)', () => {
    let min = 0;
    for (let s = 0; s < 16; s += 0.05) {
      min = Math.min(min, chassisAngle('furrow', s));
    }
    expect(min).toBeLessThanOrEqual(-4.0);
    expect(min).toBeGreaterThan(-4.5);
  });

  it('mound: mendadak ke sekitar +11,8° (tepi galikan)', () => {
    let max = 0;
    for (let s = 0; s < 30; s += 0.05) {
      max = Math.max(max, chassisAngle('mound', s));
    }
    expect(max).toBeGreaterThanOrEqual(11.7);
    // naik mendadak: dari ~0 ke puncak dalam < 0,5 m jarak
    const atBefore = chassisAngle('mound', 6.0);
    const atAfter = chassisAngle('mound', 6.15);
    expect(atAfter - atBefore).toBeGreaterThan(8); // naik mendadak < 0,5 m
  });

  it('wave: kontinu berubah namun terbatas (|θ| < 10°)', () => {
    let max = 0;
    for (let s = 0; s < 60; s += 0.1) {
      max = Math.max(max, Math.abs(chassisAngle('wave', s)));
    }
    expect(max).toBeGreaterThan(3); // memang bergelombang
    expect(max).toBeLessThan(10);
  });
});
