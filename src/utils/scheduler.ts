/**
 * Penjadwal tick deterministik untuk loop kontrol.
 * - `Date.now()` monotonic-ish cukup untuk period 10–50 ms pada Linux/Pi
 *   (koreksi drift: jadwal berikutnya = last + period, bukan akumulasi sleep).
 * - Mengukur JITTER tiap tick → menjadi bukti Tahap 1 (target p95 < 5 ms).
 */
export interface TickStats {
  ticks: number;
  jitterMaxMs: number;
  jitterAvgMs: number;
  overruns: number; // tick yang datang terlambat > period
}

export class TickScheduler {
  private timer: NodeJS.Timeout | null = null;
  private last = 0;
  private ticks = 0;
  private jitterSum = 0;
  private jitterMax = 0;
  private overruns = 0;

  constructor(
    private readonly periodMs: number,
    private readonly fn: (dtMs: number) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    this.last = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      const delta = now - this.last;
      this.last = now;
      const jitter = Math.abs(delta - this.periodMs);
      this.ticks++;
      this.jitterSum += jitter;
      if (jitter > this.jitterMax) this.jitterMax = jitter;
      if (delta > this.periodMs * 1.5) this.overruns++;
      // pakai delta NYATA (dibatasi 2× periode) supaya timing pulsa120/200 ms
      // tetap akurat walau granularitas timer OS berbeda (Windows ≈15,6 ms, Linux/Pi ≈1 ms)
      const dt = Math.min(delta, this.periodMs * 2);
      try {
        this.fn(dt);
      } catch (e) {
        // kegagalan satu tick tidak boleh mematikan scheduler
        // (relay watchdog tetap menangani bila loop benar-benar berhenti)
        // eslint-disable-next-line no-console
        console.error('[TickScheduler] tick gagal:', e);
      }
    }, this.periodMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  getStats(): TickStats {
    return {
      ticks: this.ticks,
      jitterMaxMs: +this.jitterMax.toFixed(2),
      jitterAvgMs: this.ticks ? +(this.jitterSum / this.ticks).toFixed(2) : 0,
      overruns: this.overruns,
    };
  }
}
