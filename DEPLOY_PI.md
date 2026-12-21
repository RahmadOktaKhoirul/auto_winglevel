# DEPLOY_PI.md — Runbook Pemasangan ke Raspberry Pi

Urutan langkah dari OS kosong sampai service berjalan. **Ikuti urutannya** —
tiap tahap punya "tanda lulus" sebelum lanjut ke tahap berikutnya.

> Asumsi: Pi 4 (≥2 GB) · HAT RS485/RS232 · 3 sensor SINDT · PC Windows untuk SSH.
> Kode sudah terverifikasi di PC: `build` ✓ · `20 unit test` ✓ · `4 e2e test` ✓.

---

## Tahap A — Siapkan OS

1. **Raspberry Pi Imager** → OS: **Raspberry Pi OS (64-bit) Lite**
2. Klik tombol gear (pengaturan otomatis):
   - aktifkan **SSH** (password auth), set hostname/user/password, isi Wi-Fi
3. Boot Pi → catat IP (`hostname -I` lewat kabel HDMI, atau lihat di router)
4. Dari PC: `ssh <user>@<ip-pi>`

**Tanda lulus:** shell Pi terbuka.

---

## Tahap B — Provisioning (sekali jalan)

Salin proyek ke Pi dulu (lihat kotak di bawah), lalu:

```bash
cd /opt/vat-boom-leveling
sudo bash provision.sh     # matikan console serial, pasang mosquitto/build-essential,
                           # user masuk group gpio+dialout, pip minimalmodbus
sudo reboot                # WAJIB — agar console serial benar-benar mati
```

Setelah reboot:

```bash
ls -l /dev/serial0         # HARUS ada (symlink ke UART)
groups                    # HARUS memuat: dialout gpio
```

**Tanda lulus:** `/dev/serial0` ada · user termasuk `dialout` & `gpio`.

### Opsi koneksi sensor: HAT RS485 **atau** converter USB-RS485

Proyek mendukung keduanya — cukup ubah `SERIAL_PORT` di `.env`:

| Koneksi | `SERIAL_PORT` di `.env` | Buktikan dengan |
|---|---|---|
| HAT RS485 (GPIO UART) | `/dev/serial0` | `ls -l /dev/serial0` |
| **Converter USB-RS485/422** | `/dev/rs485` (udev, lihat bawah) atau `/dev/ttyUSB0` | `ls -l /dev/ttyUSB*` |

> **1 converter cukup** untuk 3 sensor — RS485 multi-drop: A+/B− paralel ke
> 0x50/0x51/0x52. Tidak perlu 1 USB per sensor.

**Buat nama device stabil (udev rule)** — `ttyUSB0` bisa berpindah ke `ttyUSB1`
setelah reboot/replug, bisa-bisa aplikasi salah port:

```bash
lsusb                                       # catat idVendor & idProduct converter
# contoh CH340: 1a86:7523 · CP210x: 10c4:ea60 · FTDI: 0403:6001 / 0403:6015 (UGREEN)
sudo tee /etc/udev/rules.d/99-rs485.rules <<'EOF'
SUBSYSTEM=="tty", ATTRS{idVendor}=="0403", ATTRS{idProduct}=="6015", SYMLINK+="rs485"   # UGREEN FTDI FT231X (laptop ini)
SUBSYSTEM=="tty", ATTRS{idVendor}=="0403", ATTRS{idProduct}=="6001", SYMLINK+="rs485"   # FTDI FT232
SUBSYSTEM=="tty", ATTRS{idVendor}=="1a86", SYMLINK+="rs485"                             # WCH CH340/CH9102
SUBSYSTEM=="tty", ATTRS{idVendor}=="10c4", SYMLINK+="rs485"                             # Silicon Labs CP210x
SUBSYSTEM=="tty", ATTRS{idVendor}=="067b", SYMLINK+="rs485"                             # Prolific PL2303
EOF
sudo udevadm control --reload-rules && sudo udevadm trigger
ls -l /dev/rs485                            # HARUS ada → pakai ini di .env
```

> Catatan: user sudah masuk group `dialout` (provision.sh) → akses `/dev/ttyUSB*` aman.
> Converter USB tanpa isolasi galvanik berisiko kena spike dari solenoid —
> untuk mesin, pilih converter ber-isolasi (optocoupler/DC-DC) bila memungkinkan.

### Cara memindahkan kode ke Pi

**Opsi1 — Git (disarankan):**
```bash
sudo apt install -y git
cd /opt && sudo git clone https://github.com/RahmadOktaKhoirul/auto_winglevel.git vat-boom-leveling
sudo chown -R $USER:$USER vat-boom-leveling
```

**Opsi2 — scp dari Windows** (HAPUS artefak build Windows dulu!):
```powershell
# di PC, di dalam folder proyek:
Remove-Item -Recurse -Force node_modules, dist
scp -r VAT-BoomSprayer-Leveling <user>@<ip-pi>:/opt/vat-boom-leveling
```
> ⚠ **Jangan ikut-kan `node_modules`** — modul native (`epoll`, `serialport`)
> harus di-build di Linux.

---

## Tahap C — Install, build, test (di Pi)

```bash
cd /opt/vat-boom-leveling
node -v                     # Pi OS Bookworm: v18 ✓ (atau pasang Node20 via NodeSource)
npm ci                      # KALI INI tanpa --ignore-scripts: epoll ikut ter-build
npm run build
npm test                    # HARUS:4 suite,20/20 lulus
npm run test:e2e            # HARUS:1 suite,4/4 lulus
```

**Tanda lulus:** semua test hijau di Linux.

---

## Tahap D — Uji sensor dulu (belum nyala aktuator)

```bash
cd /opt/vat-boom-leveling
python3 scripts/scan_modbus.py scan --port /dev/rs485   # atau /dev/ttyUSB0
python3 scripts/scan_modbus.py read --port /dev/rs485 --once
```

Ulangi dengan `read --addr 0x50` / `0x51` / `0x52` bila perlu.

> Pakai HAT RS485? Buang `--port /dev/rs485` (default-nya `/dev/serial0`).

| Gejala | Penyebab → Solusi |
|---|---|
| `Permission denied` / `could not open port` | belum re-login setelah `provision.sh` → logout/login, atau `sudo usermod -aG dialout $USER` lalu login ulang |
| `/dev/serial0` tidak ada | Pakai HAT? → `enable_uart=1` belum aktif / console masih nyala → cek `/boot/firmware/cmdline.txt` & `/boot/firmware/config.txt` (Bookworm; di OS lama: `/boot/`), **reboot**. Pakai USB? → `ls /dev/ttyUSB*` dan set `SERIAL_PORT` di `.env` |
| Semua `GAGAL: timeout` | salah A+/B− (coba tukar), GND tidak nyambung, sensor tak dialiri9–36 V, baud beda (`--baud115200`) |
| CRC error terus | kurangi panjang kabel, tambah GND, pastikan terminasi120 Ω di2 ujung, hindari paralel berlebih |
| Angka tidak masuk akal | peta register lama (0x3A float32) sudah diganti → **sudut =0x3D..0x3F int16 ×180/32768**. Jalankan `scan_modbus.py raw --addr 0x50` untuk melihat register mentah & memastikan sumbu (`SENSOR_AXIS_INDEX`) |

**Tanda lulus:** ketiga alamat mengembalikan sudut yang berubah saat sensor dimiringkan.

---

## Tahap E — Jalankan mode RS485 (actuator masih SIM)

```bash
cp .env.example .env
# edit .env:
#   SERIAL_MODE=rs485
#   ACTUATOR_MODE=sim        # dulu — relay BELUM dipasang
#   HMI_MODE=sim
#   PROFILE=instan
#   SCENARIO=wave            # tidak berpengaruh di mode rs485

node dist/main.js            # atau: npm run start:prod
```

Dari PC lain (atau terminal sama):
```bash
curl http://<ip-pi>:3001/api/state
```

Checklist **Tanda lulus**:
- [ ] `leveling.state` = `BOOT` → lalu `AUTO_MONITORING`
- [ ] `latest.theta.c/l/r` bergerak mengikuti kemiringan sensor (nilai finite, |θ|≤30°)
- [ ] `tick.jitterAvgMs` **< 5** (ideal di Pi/Linux), `overruns` kecil → **bukti Tahap 1**
- [ ] **Uji timeout:** cabut kabel sensor `0x52` → dalam ≤250 ms `state`=`SAFE_HOLD`,
      LED/log alarm; pasang lagi → `state` kembali `AUTO_MONITORING`
- [ ] `POST /api/estop` `{"active":true}` → `SAFE_HOLD`; `{"active":false}` → pulih
- [ ] `POST /api/profile` `{"profile":"standar"}` → log berubah ke profil standar

---

## Tahap F — Aktuator & HMI (⚠ hati-hati)

**Urutan aman: uji beban lampu/buzzer DULU, solenoid hidrolik TERAKHIR.**

Wiring (lihat `src/shared/constants/pin.constants.ts`):

| GPIO | Ke |
|---|---|
| 18 / 23 / 24 / 25 | IN driver relay: kiri-NAIK, kiri-TURUN, kanan-NAIK, kanan-TURUN |
| 5 / 6 | tombol AUTO / MANUAL (ke GND, aktif LOW) |
| 26 | kontak **NC E-Stop** (+ pull-up10 kΩ ke3,3 V) |
| 13 / 19 / 12 | LED RUN / LED ALARM / buzzer |
| GND | GND driver relay & HMI |

> - Pastikan modul relay **memicu di3,3 V** (uji: `raspi-gpio set18 op` / set GPIO tinggi manual)
> - Level aktif diatur `RELAY_ACTIVE_HIGH` di `.env`
> - **E-Stop tetap memutus koil lewat kontak hardware** — GPIO hanya memantau

```bash
# .env: ACTUATOR_MODE=gpio, HMI_MODE=gpio
node dist/main.js
```
Checklist:
- [ ] Semua relay OFF saat boot (sebelum & sesudah aplikasi jalan)
- [ ] `POST /api/manual` `{"side":"L","dir":1}` → relay kiri-NAIK menyala (lampu uji)
- [ ] Ganti arah → terdengar jeda (dead-time) — **tidak pernah dua koil satu sisi bersamaan**
- [ ] Tekan tombol MANUAL fisik → mode berubah; LED RUN/ALARM sesuai state
- [ ] **Cabut E-Stop → koil mati langsung** (tanpa menunggu software!)
- [ ] Baru sambung solenoid hidrolik (daya12/24 V terpisah, ada flyback dioda)

---

## Tahap G — MQTT + PM2 (produksi)

```bash
sudo apt install -y mosquitto mosquitto-clients
systemctl status mosquitto --no-pager        # active (running)

# .env: MQTT_ENABLED=true, MQTT_URL=mqtt://localhost:1883
npm run build

pm2 start ecosystem.config.yml
pm2 logs vat-boom-leveling --lines 30        # pantau
pm2 save                                     # simpan daftar proses
pm2 startup                                  # IKUTI perintah sudo yang dicetak
```

Verifikasi:
```bash
mosquitto_sub -t boom/telemetry -C 3         # payload JSON mengalir
mosquitto_sub -t boom/status                 # "online" (LWT: "offline" bila proses mati)
curl http://<ip-pi>:3001/api/state           # leveling.uptimeMs terus naik
```

**Tanda lulus:** `pm2 list` → `vat-boom-leveling` **online**; service tetap hidup
setelah `sudo reboot` (auto-start dari `pm2 startup`).

> Perintah kontrol saat ini lewat **REST `/api/*`** (`mode`, `manual`, `estop`,
> `profile`). Subscriber `boom/cmd` sudah disiapkan di `MqttService.subscribe()` —
> tinggal dipanggil saat dashboard MQTT sudah jadi.

---

## Troubleshooting cepat

| Masalah | Solusi |
|---|---|
| `npm ci` gagal build `epoll` | pastikan `build-essential` terpasang (`sudo bash provision.sh`) |
| `EACCES` buka serial/GPIO | user belum di group `dialout`/`gpio` → re-login |
| Aplikasi mati-mati di PM2 | `pm2 logs` — umumnya port dipakai proses lama: `pm2 delete all && pm2 start ecosystem.config.yml` |
| Tick lambat / jitter besar | lihat `tick.*` di `/api/state`; tutup proses berat; di Pi pastikan `scaling_governor=performance` |
| SD cepat aus | log PM2 jangan dibiarkan menumpuk: `pm2 install pm2-logrotate`; pertimbangkan root read-only (Tahap7 plan) |
| Relay menyala terbalik | ubah `RELAY_ACTIVE_HIGH` di `.env` |
| `boom/status` = offline terus | cek `MQTT_ENABLED` & `systemctl status mosquitto` |

---

## Ringkasan perintah (copy-paste, Pi sudah terisi kode)

```bash
sudo bash provision.sh && sudo reboot        # setelah reboot:
cd /opt/vat-boom-leveling
npm ci && npm run build && npm test && npm run test:e2e
python3 scripts/scan_modbus.py read --once   # + --port /dev/rs485 bila USB
cp .env.example .env && nano .env           # SERIAL_MODE=rs485 dulu
node dist/main.js                            # uji Tahap E
# setelah aktuator & sensor oke:
sudo apt install -y mosquitto mosquitto-clients
# MQTT_ENABLED=true di .env, lalu:
pm2 start ecosystem.config.yml && pm2 save && pm2 startup
```
