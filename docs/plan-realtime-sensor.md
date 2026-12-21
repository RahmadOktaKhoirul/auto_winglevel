# Plan — Tampilan Realtime Nilai Sensor (1 Hz)

> **STATUS: SELESAI** (task 1–5 tereksekusi) — `npm run build` ✓ · `npm test` 26 ✓ ·
> `npm run test:e2e` 7 ✓ · smoke `GET /api/sensors` + `GET /dashboard` ✓.
> Dibuka di: `http://<host>:3001/dashboard`

**Next action** membuat tampilan yang menampilkan nilai sensor secara realtime perdetik,
diambil dari data yang sudah dihasilkan mode simulasi (`SERIAL_MODE=sim`) maupun RS485 nyata.

| | |
|---|---|
| Bentuk | Halaman HTML minimal yang disajikan backend + endpoint data dedicated |
| Transport | Polling `GET` tiap **1000 ms** (bukan SSE/WebSocket) |
| Isi layar | 3 sudut sensor **+** state machine, mode, E-Stop, relay, alarm, koneksi |
| Definisi "realtime perdetik" | **Refresh tampilan 1 detik**; sampling & loop kontrol tidak diubah |
| Dependensi baru | **Tidak ada** (vanilla HTML/JS/CSS, `@types/express` sudah ada) |

> Prinsip utama: **tidak menyentuh loop kontrol 20 ms, `POLL_MS`, atau `telemetryMs`.**
> Tampilan hanya *membaca* — modifikasi simulasi tidak diperlukan karena `InclinometerService`
> sudah menghasilkan sudut tiap `POLL_MS` (10 ms) di mode sim.

---

## 1. Endpoint data — `GET /api/sensors`

**File:** `src/modules/telemetry/telemetry.controller.ts` (tambah handler)
**File:** `src/modules/telemetry/telemetry.module.ts` (tambah import `InclinometerModule`, `ActuatorModule`)

Ambil snapshot *terbaru* langsung dari service (bukan dari ring buffer 500 ms), sehingga
nilai yang ditampilkan paling segar + bisa diketahui umurnya.

```jsonc
{
  "t": 1734567890123,           // epoch ms saat request
  "serialMode": "sim",           // sim | rs485
  "scenario": "wave",
  "pollMs": 10,
  "connected": true,
  "sensors": [
    { "key": "c", "addr": "0x50", "label": "0x50 sasis",      "deg": 3.21, "ageMs": 12 },
    { "key": "l", "addr": "0x51", "label": "0x51 sayap kiri", "deg": 2.98, "ageMs": 12 },
    { "key": "r", "addr": "0x52", "label": "0x52 sayap kanan","deg": -3.05,"ageMs": 12 }
  ],
  "stale": false,                 // true bila ageMs > BOOM.RS485_TIMEOUT (250 ms)
  "control": {
    "state": "AUTO_MONITORING",   // BoomLevelingService.getState()
    "mode": "AUTO", "estop": false, "profile": "instan",
    "subs": { "L": "...", "R": "..." },
    "alarms": 0, "crcErrors": 0
  },
  "relay": { "L": { "on": false, "dir": 0 }, "R": { "on": false, "dir": 0 } }
}
```

- `deg: null` bila sensor belum pernah valid → frontend menampilkan `--`.
- `ageMs` = `Date.now() - snap.lastFrame[key]`; inilah yang membedakan *segar* vs *stale*
  (penting di mode `rs485` bila port gagal).

## 2. Halaman tampilan — `GET /dashboard`

**File baru:** `public/dashboard.html` (HTML + CSS + JS inline, tanpa build step)
**File:** `src/app.controller.ts` (atau controller baru `dashboard.controller.ts`) — `@Get('dashboard')`
dengan `@Res() res` → `res.sendFile(join(process.cwd(), 'public/dashboard.html'))` + header `Cache-Control: no-store`.
Tidak pakai `@nestjs/serve-static` (hindari dependensi baru).

**Isi layar (vanilla JS, tema gelap industrial):**
- 3 kartu besar sudut: **Sasis / Sayap Kiri / Sayap Kanan** — angka `x.xx °`, badge stale, umur data (`12 ms lalu`).
- Baris status: `state machine` · mode kerja · E-Stop · profil · jumlah alarm · CRC error · mode (`sim`/`rs485`).
- Indikator relay L/R: panah NAİK / TURUN / netral.
- Lampu koneksi: hijau = segar, kuning = stale, merah = `OFFLINE`.

**Pola fetch 1 Hz:**
```js
const tick = async () => {
  try {
    const r = await fetch('/api/sensors', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (!r.ok) throw new Error(r.status);
    render(await r.json());
  } catch { renderOffline(); }
};
tick(); setInterval(tick, 1000);   // update tiap 1 detik, tanpa reload halaman
```
- Jika request pernah gagal, interval tetap jalan → otomatis pulih saat server hidup lagi.
- Tidak ada animasi berat, tidak ada library chart (grafik riwayat = opsi lanjutan).

## 3. Pengujian

- **e2e** (`test/app.e2e-spec.ts`): `GET /api/sensors` → 200, `sensors.length === 3`,
  tiap entri punya `key/label/deg/ageMs`, `control.state` string, `relay.L` ada;
  `GET /dashboard` → 200 & `content-type` html.
- **unit** (opsional): helper `buildSensorPayload(snapshot)` diuji untuk kasus `deg: null` dan `stale`.
- **smoke manual (PC, mode sim):**
  1. `npm run build && npm test && npm run test:e2e` → lulus.
  2. `node dist/main.js` → buka `http://localhost:3001/dashboard`.
  3. Nilai bergerak tiap detik; ubah `SCENARIO` / tekan `POST /api/estop` → layar ikut berubah ≤1 dtk.
  4. Matikan server → badge OFFLINE, nyalakan lagi → pulih sendiri.

## 4. Dokumentasi

- `README.md`: tambah baris `GET /api/sensors` & `GET /dashboard` di tabel API + catatan singkat cara membuka.
- `.env.example`: tidak berubah (tidak ada env baru).

---

## Urutan eksekusi

| # | Task | File | Estimasi |
|---|---|---|---|
| 1 | Endpoint `GET /api/sensors` + wiring DI | `telemetry.controller.ts`, `telemetry.module.ts` | kecil |
| 2 | Sajikan halaman `GET /dashboard` | `public/dashboard.html`, `app.controller.ts` | sedang |
| 3 | E2E test endpoint + halaman | `test/app.e2e-spec.ts` | kecil |
| 4 | Smoke test mode sim di PC | — | kecil |
| 5 | Update README (tabel API + cara akses) | `README.md` | kecil |

**Kriteria selesai:**
1. `npm run build`, `npm test`, `npm run test:e2e` tetap lulus (regresi nol).
2. `http://localhost:3001/dashboard` menampilkan 3 nilai sensor yang berubah tiap ±1 detik tanpa reload.
3. State, relay, alarm, dan status koneksi ikut tampil dan sinkron ≤1 detik.
4. Loop kontrol 20 ms, `POLL_MS`, `telemetryMs`, dan perilaku relay **tidak berubah**.
5. Berjalan di Windows (mode sim) maupun Raspberry Pi (mode rs485) tanpa perubahan kode.

## Opsi lanjutan (di luar scope plan ini)

- Grafik riwayat 60 detik (ring buffer khusus 1 Hz, canvas tulis tangan).
- Tombol kontrol dari halaman (`POST /api/mode`, `/api/estop`, `/api/profile`) + ganti `SCENARIO`.
- Mode streaming SSE bila kelak butuh refresh < 1 detik.
