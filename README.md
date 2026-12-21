# VAT-BoomSprayer-Leveling

Firmware/edge-service **Automatic Boom Leveling** — 3× WitMotion SINDT-RS485
(`0x50` sasis · `0x51` sayap kiri · `0x52` sayap kanan) pada **Raspberry Pi 4 + HAT RS485**.

Struktur mengikuti proyek referensi **`VAT-BoomSprayer-MCU-BnK`** (NestJS modules,
`shared/`, `utils/`, `test/`, Jest kolokasi, `.gitlab-ci.yml`) · Service manager: **PM2** ·
Logika & parameter = port 1:1 dari **`../simulasi/sim.js`** (terverifikasi
`node ../simulasi/_headless_test.js`).

> **Status terverifikasi (di PC):** `npm run build` ✓ · **20 unit test lulus** ✓ ·
> **4 e2e test lulus** ✓ · smoke test runtime (`/api/state`, E-Stop → SAFE_HOLD) ✓

---

## Menjalankan

```bash
# ---- Di PC (tanpa hardware, mode SIM) ----
npm install --ignore-scripts     # di Windows; epoll hanya untuk Linux
npm run build
npm test                         # unit test (matriks skenario dokumen)
npm run test:e2e                 # uji graph DI + REST
npm run start:dev                # watch mode, atau: node dist/main.js
# buka http://localhost:3001/api/state

# ---- Di Raspberry Pi (hardware nyata) ----
sudo bash provision.sh            # serial console OFF, mosquitto, pm2, user gpio
cp .env.example .env             # set SERIAL_MODE=rs485, ACTUATOR_MODE=gpio, HMI_MODE=gpio
npm ci && npm run build
pm2 start ecosystem.config.yml && pm2 save && pm2 startup
python3 scripts/scan_modbus.py   # verifikasi sensor 0x50/0x51/0x52
```

---

## Peta struktur — "mau ubah apa, buka di mana"

| Mau mengubah… | Buka folder/file |
|---|---|
| Logika kontrol (deadband, pulsa, emergency, profil) | `src/modules/boom-leveling/boom-control.ts` + uji di `boom-leveling.spec.ts` |
| Parameter/angka (120/200 ms, −8°, +15°, timeout250 ms) | `src/shared/constants/boom.constants.ts` |
| Cara baca sensor (baud, alamat, register, retry) | `src/modules/inclinometer/inclinometer.service.ts` + `src/shared/constants/sensor.constants.ts` |
| Skenario simulasi (flat/furrow/mound/wave) | `chassisAngle()` di `inclinometer.service.ts` |
| Pin GPIO, relay, tombol, LED | `src/shared/constants/pin.constants.ts` |
| Interlock/dead-time/watchdog relay | `src/modules/actuator/actuator.service.ts` |
| Tombol/LED/E-Stop (HMI) | `src/modules/hmi/hmi.service.ts` |
| Topik & payload MQTT | `src/modules/mqtt/mqtt.service.ts` + `telemetry.service.ts` |
| Endpoint REST/dashboard | `src/modules/telemetry/telemetry.controller.ts` + `dashboard.controller.ts` + `public/dashboard.html` |
| Env/konfigurasi | `.env` (lihat `.env.example`) + `src/shared/configuration/configuration.ts` |
| Infra (PM2, provisioning) | `ecosystem.config.yml`, `provision.sh` |
| Alat bantu (scan sensor) | `scripts/scan_modbus.py` |

**Aturan dependensi:** `modules/*` → `shared/*` & `utils/*`; antar-module hanya lewat
constructor injection; komunikasi jaringan (MQTT) tidak pernah dipanggil di dalam
loop kontrol.

---

## Struktur direktori

```
VAT-BoomSprayer-Leveling/
├── package.json · nest-cli.json · tsconfig*.json · .eslintrc.js · .prettierrc
├── .env.example · ecosystem.config.yml (PM2) · provision.sh · .gitlab-ci.yml
├── scripts/scan_modbus.py            # verifikasi3 sensor (Tahap 0)
├── scripts/make_dashboard_assets.py  # regenerasi aset /dashboard dari render simulasi
├── public/                           # aset halaman /dashboard (express.static)
│   ├── dashboard.html                # tampilan realtime: 3 sudut + orientasi 3D + panduan aksi
│   └── model.png · boom_left.png · boom_right.png   # render unit & sayap (dari simulasi)
├── src/
│   ├── main.ts · app.module.ts · app.controller.ts · app.service.ts
│   ├── modules/
│   │   ├── inclinometer/   # baca3 sensor RS485 + mode sim (mini-plant tertutup)
│   │   ├── boom-leveling/  # ★ BoomController (state machine) + orkestrasi tick20 ms
│   │   ├── actuator/       # relay GPIO: interlock, dead-time, watchdog100 ms
│   │   ├── hmi/            # tombol AUTO/MANUAL, LED, pantau E-Stop (debounce20 ms)
│   │   ├── mqtt/           # publish boom/telemetry · LWT · subscribe boom/cmd
│   │   └── telemetry/      # REST /api/* + ring buffer telemetri & alarm + halaman /dashboard
│   ├── shared/
│   │   ├── configuration/configuration.ts   # env → AppConfig
│   │   └── constants/  boom · sensor · pin
│   └── utils/  modbus.ts (CRC16, decode sudut int16 0x3D..0x3F) · scheduler.ts (tick + jitter)
└── test/  app.e2e-spec.ts · jest-e2e.json
```

---

## API (untuk dashboard Next.js)

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/` · `/health` | sapaan & liveness |
| GET | `/api/state` | state machine, profil, HMI, MQTT, frame terakhir, **statistik jitter tick** |
| GET | `/api/sensors` | **snapshot sensor terbaru** (3 sudut + umur data `ageMs` + `stale`), state, relay — dipoll halaman `/dashboard` |
| GET | `/dashboard` | **tampilan realtime** (HTML, refresh tiap 1 dtk, tanpa dependensi) |
| GET | `/api/telemetry?limit=` | riwayat ring (500 frame) |
| GET | `/api/alarms?limit=` | riwayat alarm |
| POST | `/api/mode` | `{"mode":"AUTO"\|"MANUAL"}` |
| POST | `/api/manual` | `{"side":"L"\|"R","dir":-1\|0\|1}` (tarik tuas) |
| POST | `/api/estop` | `{"active":true\|false}` |
| POST | `/api/profile` | `{"profile":"instan"\|"standar"}` |

MQTT (bila `MQTT_ENABLED=true`): publish `boom/telemetry`, `boom/status` (LWT),
subscribe `boom/cmd`.

---

## Environment (`.env`)

| Variasi | Default | Keterangan |
|---|---|---|
| `SERIAL_MODE` | `sim` | `sim` (PC) \| `rs485` (Pi) |
| `SERIAL_PORT` / `SERIAL_BAUD` | `/dev/serial0` / `38400` | jangan pakai `ttyAMA0/ttyS0` |
| `POLL_MS` | `10` | periode polling sensor |
| `ACTUATOR_MODE` / `HMI_MODE` | `sim` | `sim` \| `gpio` |
| `MQTT_ENABLED` / `MQTT_URL` | `false` / `localhost:1883` | |
| `PROFILE` | `instan` | `instan` (nol delay) \| `standar` (dokumen120/200 ms) |
| `SCENARIO` | `wave` | skenario mini-plant sim: `flat`/`furrow`/`mound`/`wave` |
| `SENSOR_AXIS_INDEX` | `0` | sumbu sudut dipakai (0=X,1=Y,2=Z) sesuai pemasangan |

---

## Catatan penting

1. **Keselamatan tidak ditangani software semata** — E-Stop berupa **kontak NC yang
   memutus koil secara hardware**; watchdog relay100 ms + interlock ada di dalam
   `ActuatorService` sebagai lapis kedua.
2. **Windows vs Pi:** granularitas timer Windows ≈15,6 ms sehingga tick terukur
   ~31 ms saat dev (lihat `tick.jitter*` di `/api/state`); di Pi/Linux gunakan
   hasil ukur Tahap 1 sebagai bukti (target p95 < 5 ms).
3. **Install di Windows** memakai `--ignore-scripts` karena dependensi native
   `epoll` (dari `onoff`) hanya untuk Linux — di Pi jalankan `npm ci` normal
   (`provision.sh` sudah memasang `build-essential`).
4. **Peta register TERVERIFIKASI dari dokumentasi resmi WitMotion** (dibaca dari
   `Explore/Software/Witmotion(...)/Config/`: `RegEditor/WT901C-485.xml` untuk peta
   register, `CommandPanel/wt901c-485.xml` untuk perintah; `mapping.xml` memetakan
   **SINDT-485 → wt901c-485.xml**):
   - **Sudut X/Y/Z = register `0x3D–0x3F`, int16 × 180/32768 derajat**
     (⚠ **bukan** float32, dan `0x3A` = magnet X — dugaan lama salah)
   - **Kalibrasi nol** = tulis fungsi `0x06` ke reg `0x01` nilai `0x0008`
     (*Angle Reference*), lalu simpan `0x00=0x0000`
   - Unlock register sebelum ubah konfigurasi: `0x69 = 0xB588`
   - Suhu `0x40` (int16/100), baud `0x04`, alamat `0x1A`, bandwidth `0x1F`
   Verifikasi di lapangan dengan `scripts/scan_modbus.py` (sub-perintah
   `scan/read/stress/raw/zero`).
