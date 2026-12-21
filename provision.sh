#!/usr/bin/env bash
# =====================================================================
# Provisioning Raspberry Pi 4 — VAT-BoomSprayer-Leveling
# Jalankan sekali sebagai root:  sudo bash provision.sh
# =====================================================================
set -euo pipefail

# Deteksi lokasi partisi boot:
#   Bookworm (Debian 12) & lebih baru -> /boot/firmware
#   Bullseye & lebih lama             -> /boot
if [ -f /boot/firmware/cmdline.txt ]; then
  BOOT_DIR=/boot/firmware
elif [ -f /boot/cmdline.txt ]; then
  BOOT_DIR=/boot
else
  echo "FATAL: cmdline.txt tidak ditemukan di /boot/firmware maupun /boot" >&2
  exit 1
fi
echo "== 0. Partisi boot terdeteksi: $BOOT_DIR =="

echo "== 1. Serial console HARUS dimatikan (agar /dev/serial0 bersih) =="
if grep -q "console=serial0,115200" "$BOOT_DIR/cmdline.txt" 2>/dev/null; then
  sed -i 's/console=serial0,115200[, ]*//' "$BOOT_DIR/cmdline.txt"
  echo "   console=serial0 dihapus dari cmdline.txt"
else
  echo "   sudah tidak ada console serial — OK"
fi

echo "== 2. Aktifkan UART hardware =="
grep -q "^enable_uart=1" "$BOOT_DIR/config.txt" 2>/dev/null || echo "enable_uart=1" >> "$BOOT_DIR/config.txt"

echo "== 3. Dependensi sistem =="
apt-get update
apt-get install -y mosquitto mosquitto-clients build-essential python3-dev python3-pip

echo "== 4. Dependensi Node (PM2 + log rotate) =="
if ! command -v pm2 >/dev/null; then npm i -g pm2; fi
pm2 install pm2-logrotate || true

echo "== 5. User aplikasi & izin GPIO/serial =="
TARGET_USER="${SUDO_USER:-boom}"
id -u "$TARGET_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$TARGET_USER"
usermod -aG gpio,dialout "$TARGET_USER" || true
echo "   user '$TARGET_USER' ditambahkan ke group gpio & dialout (re-login setelah ini)"

echo "== 6. Folder aplikasi =="
mkdir -p /opt/vat-boom-leveling && chown -R "$TARGET_USER:$TARGET_USER" /opt/vat-boom-leveling

echo "== 7. Verifikasi port serial =="
ls -l /dev/serial0 || echo "   PERHATIAN: /dev/serial0 tidak ditemukan — cek HAT & enable_uart (reboot dulu setelah provision)"

echo "== 8. Alat bantu sensor =="
if python3 -c "import minimalmodbus" 2>/dev/null; then
  echo "   minimalmodbus sudah terpasang — OK"
else
  # Bookworm/Trixie aktifkan PEP 668 (externally-managed-environment),
  # jadi pip butuh --break-system-packages. Aman untuk paket pure-Python.
  pip3 install --quiet --break-system-packages minimalmodbus \
    || echo "   pip3 gagal — jalankan manual: pip3 install --break-system-packages minimalmodbus"
fi

echo ""
echo "Selesai. LANGKAH BERIKUTNYA (sebagai user '$TARGET_USER', BUKAN root):"
echo "  1) reboot dulu agar console serial mati total:  sudo reboot"
echo "  2) salin/clone proyek ke /opt/vat-boom-leveling (JANGAN ikut node_modules)"
echo "  3) cd /opt/vat-boom-leveling && npm ci && npm run build && npm test"
echo "  4) cp .env.example .env  lalu set SERIAL_MODE=rs485, ACTUATOR_MODE=sim dulu"
echo "  5) python3 scripts/scan_modbus.py --once     # verifikasi 0x50/0x51/0x52"
echo "  6) node dist/main.js  lalu buka http://<ip-pi>:3001/api/state"
