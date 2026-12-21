#!/usr/bin/env python3
"""
Test sensor WitMotion SINDT-485 (protokol WT901C-485, Modbus RTU).

SUMBER DOKUMENTASI (dibaca langsung dari instalasi software resmi WitMotion):
  Explore/Software/Witmotion(V2025.12.9.0)/Config/
    ├── ConfigurationSpace/RegEditor/WT901C-485.xml   -> peta register + skala
    └── CommandPanel/wt901c-485.xml                   -> perintah kalibrasi/konfig
    (mapping.xml: SINDT-485 -> wt901c-485.xml)

PETA REGISTER (hasil pembacaan dokumen di atas):
  0x00  save/konfig      (write 0 = SIMPAN, write 1 = factory reset)
  0x01  perintah kalibrasi: 0x0003=height cal, 0x0004=Z zero, 0x0008=ANGLE REFERENCE (nol sudut)
  0x04  baud rate (kode)     0x1A  alamat device      0x1F  bandwidth
  0x22  sleep                0x23  arah pasang        0x24  algoritma
  0x34..0x36 accel X/Y/Z (int16 x 16/32768 g)
  0x37..0x39 gyro  X/Y/Z (int16 x 2000/32768 dps)
  0x3A..0x3C magnet X/Y/Z (raw)
  0x3D..0x3F SUDUT X/Y/Z  (int16 x 180/32768 derajat)   <-- sudut ada di SINI
  0x40      suhu        (int16 / 100 °C)
  0x69      unlock key  (nilai 0xB588 sebelum menulis konfigurasi)

Catatan: TIDAK ada sudut float32 di 0x3A — 0x3A adalah magnet X.

Penggunaan (di Raspberry Pi):
  python3 scripts/scan_modbus.py scan
  python3 scripts/scan_modbus.py read --addr 0x50
  python3 scripts/scan_modbus.py stress --seconds 10
  python3 scripts/scan_modbus.py raw --addr 0x50
  python3 scripts/scan_modbus.py zero --addr 0x50 --yes     # kalibrasi nol (unit HARUS datar)
  python3 scripts/scan_modbus.py --debug read --once        # tampilkan frame Modbus
"""
import argparse
import statistics
import sys
import time

try:
    import minimalmodbus
except ImportError:
    print("Butuh minimalmodbus:  pip3 install minimalmodbus")
    sys.exit(1)

# ---------------------------------------------------------------------------
# Peta register & konstanta (dari dokumentasi WitMotion di atas)
# ---------------------------------------------------------------------------
REG_SAVE = 0x00
REG_CMD = 0x01
REG_BAUD = 0x04
REG_ADDR = 0x1A
REG_BANDWIDTH = 0x1F
REG_SLEEP = 0x22
REG_DIRECTION = 0x23
REG_ALGORITHM = 0x24
REG_ACCEL_X = 0x34
REG_GYRO_X = 0x37
REG_ANGLE_X = 0x3D
REG_TEMP = 0x40
REG_UNLOCK = 0x69

UNLOCK_KEY = 0xB588
CMD_HEIGHT_CAL = 0x0003
CMD_Z_ZERO = 0x0004
CMD_ANGLE_REFERENCE = 0x0008

ANGLE_SCALE = 180.0 / 32768.0   # int16 -> derajat
ACCEL_SCALE = 16.0 / 32768.0    # int16 -> g
GYRO_SCALE = 2000.0 / 32768.0   # int16 -> dps

DEFAULT_ADDRS = [0x50, 0x51, 0x52]


def s16(v: int) -> int:
    """Konversi register unsigned16 -> signed int16."""
    return v - 0x10000 if v > 0x7FFF else v


def make_instrument(port: str, baud: int, addr: int, timeout: float,
                    debug: bool = False) -> minimalmodbus.Instrument:
    inst = minimalmodbus.Instrument(port, addr, mode="rtu")
    inst.serial.baudrate = baud
    inst.serial.bytesize = 8
    inst.serial.parity = "N"
    inst.serial.stopbits = 1
    inst.serial.timeout = timeout
    inst.clear_buffers_before_each_transaction = True
    inst.debug = debug
    return inst


def read_u16(inst, reg: int, count: int = 1):
    regs = inst.read_registers(reg, count, functioncode=3)
    return regs if count > 1 else regs[0]


def read_angles(inst):
    """Baca sudut X/Y/Z dari0x3D..0x3F (int16 x 180/32768)."""
    regs = read_u16(inst, REG_ANGLE_X, 3)
    return tuple(s16(r) * ANGLE_SCALE for r in regs)


def read_config(inst) -> dict:
    return {
        "baud_code": read_u16(inst, REG_BAUD),
        "addr": read_u16(inst, REG_ADDR),
        "bandwidth": read_u16(inst, REG_BANDWIDTH),
        "direction": read_u16(inst, REG_DIRECTION),
        "algorithm": read_u16(inst, REG_ALGORITHM),
    }


def unlock(inst):
    """Buka kunci register sebelum menulis konfigurasi (0x69 = 0xB588)."""
    inst.write_register(REG_UNLOCK, UNLOCK_KEY, functioncode=6)
    time.sleep(0.05)


def save(inst):
    """Simpan konfigurasi ke memori non-volatile (0x00 = 0x0000)."""
    inst.write_register(REG_SAVE, 0x0000, functioncode=6)
    time.sleep(0.05)


def fmt_angles(t) -> str:
    return f"X={t[0]:+8.2f}°  Y={t[1]:+8.2f}°  Z={t[2]:+8.2f}°"


# ---------------------------------------------------------------------------
# Sub-perintah
# ---------------------------------------------------------------------------
def cmd_scan(args):
    print(f"Memindai alamat Modbus di {args.port} @ {args.baud} …")
    # Cek port dulu: error "dipakai aplikasi lain / port hilang" jangan
    # dikira "tidak ada perangkat" (menyesatkan waktu debugging wiring).
    try:
        probe = make_instrument(args.port, args.baud, 0x01, 0.05)
        probe.serial.close()
    except Exception as e:
        msg = str(e)
        if "Permission" in msg or "Access is denied" in msg:
            print(f"  ✘ Port {args.port} tidak bisa dibuka — kemungkinan masih "
                  "dipakai aplikasi lain (WitMotion?). Tutup aplikasi itu lalu ulangi.")
        elif "FileNotFound" in msg or "cannot find the file" in msg:
            print(f"  ✘ Port {args.port} tidak ada — converter lepas? "
                  "Cek Device Manager (nomor COM bisa berubah).")
        else:
            print(f"  ✘ Port {args.port} gagal dibuka: {e}")
        return 1
    found = []
    for addr in range(0x01, 0x80):
        try:
            inst = make_instrument(args.port, args.baud, addr, 0.05)
            read_angles(inst)
            found.append(addr)
            print(f"  ✔ ditemukan: 0x{addr:02X}")
        except Exception:
            pass
    if not found:
        print("  ✘ tidak ada perangkat. Cek: kabel A+/B−, GND, daya9–36 V, "
              "terminasi120 Ω, /dev/serial0, baud.")
        return 1
    print(f"\nDitemukan {len(found)} perangkat: "
          + ", ".join(f"0x{a:02X}" for a in found))
    return 0


def cmd_read(args):
    addrs = [args.addr] if args.addr else DEFAULT_ADDRS
    print(f"Membaca {', '.join(hex(a) for a in addrs)} dari {args.port} "
          f"@ {args.baud} (skala sudut int16 x 180/32768)\n")
    loop = not args.once
    ok = {a: 0 for a in addrs}
    fail = {a: 0 for a in addrs}
    try:
        while True:
            for a in addrs:
                try:
                    inst = make_instrument(args.port, args.baud, a, args.timeout,
                                           debug=args.debug)
                    ang = read_angles(inst)
                    cfg = read_config(inst)
                    temp = s16(read_u16(inst, REG_TEMP)) / 100.0
                    ok[a] += 1
                    print(f" 0x{a:02X} {fmt_angles(ang)}  T={temp:5.1f}°C  "
                          f"baud_code={cfg['baud_code']} dir={cfg['direction']} "
                          f"alg={cfg['algorithm']}")
                except Exception as e:
                    fail[a] += 1
                    print(f" 0x{a:02X} GAGAL: {e}")
            print("-" * 78)
            if not loop:
                break
            time.sleep(args.interval)
    except KeyboardInterrupt:
        pass
    print("\nRingkasan:")
    for a in addrs:
        st = "OK" if ok[a] and not fail[a] else ("SEBAGIAN" if ok[a] else "MATI")
        print(f"  0x{a:02X}: {st} (sukses={ok[a]}, gagal={fail[a]})")
    return 0


def cmd_stress(args):
    """Uji3 sensor berantai: rate, latensi, CRC/timeout — bukti Tahap 1."""
    addrs = DEFAULT_ADDRS
    print(f"Stress test {args.seconds}s — poll {len(addrs)} sensor berurutan "
          f"di {args.port} @ {args.baud}\n")
    lat = []
    ok = fail = 0
    deadline = time.time() + args.seconds
    cycles = 0
    try:
        while time.time() < deadline:
            for a in addrs:
                t0 = time.perf_counter()
                try:
                    inst = make_instrument(args.port, args.baud, a, args.timeout)
                    read_angles(inst)
                    lat.append((time.perf_counter() - t0) * 1000)
                    ok += 1
                except Exception:
                    fail += 1
            cycles += 1
    except KeyboardInterrupt:
        pass
    total = ok + fail
    if lat:
        lat.sort()
        p95 = lat[min(len(lat) - 1, int(len(lat) * 0.95))]
        print(f"Cycles      : {cycles}")
        print(f"Read OK     : {ok}/{total}  ({100.0 * ok / max(total, 1):.1f}%)")
        print(f"Gagal/CRC   : {fail}")
        print(f"Rate        : {cycles / args.seconds:.1f} cycle/s "
              f"({cycles / args.seconds * len(addrs):.1f} frame/s)")
        print(f"Latensi     : rata2 {statistics.mean(lat):.1f} ms · "
              f"median {statistics.median(lat):.1f} ms · p95 {p95:.1f} ms · "
              f"max {max(lat):.1f} ms")
        print(f"\nCatatan: polling3 sensor berurutan → interval per siklus "
              f"≈ {1000 * args.seconds / max(cycles, 1):.0f} ms; "
              f"untuk kontrol20 ms, lakukan dari task terpisah (lihat plan).")
    else:
        print("Tidak ada pembacaan berhasil — cek wiring dulu (scan).")
        return 1
    return 0


def cmd_raw(args):
    """Dump mentah register0x30..0x4F — untuk verifikasi firmware/sumbu."""
    inst = make_instrument(args.port, args.baud, args.addr, args.timeout,
                           debug=args.debug)
    names = {
        0x34: "accel X", 0x35: "accel Y", 0x36: "accel Z",
        0x37: "gyro X", 0x38: "gyro Y", 0x39: "gyro Z",
        0x3A: "mag X", 0x3B: "mag Y", 0x3C: "mag Z",
        0x3D: "SUDUT X", 0x3E: "SUDUT Y", 0x3F: "SUDUT Z",
        0x40: "suhu",
    }
    regs = inst.read_registers(0x30, 0x20, functioncode=3)
    print(f"Dump register 0x30..0x4F — device 0x{args.addr:02X}\n")
    for i, raw in enumerate(regs):
        reg = 0x30 + i
        name = names.get(reg, "")
        extra = ""
        if name.startswith("SUDUT"):
            extra = f"  -> {s16(raw) * ANGLE_SCALE:+.2f}°"
        elif name.startswith("accel"):
            extra = f"  -> {s16(raw) * ACCEL_SCALE:+.3f} g"
        elif name.startswith("gyro"):
            extra = f"  -> {s16(raw) * GYRO_SCALE:+.2f} dps"
        elif name == "suhu":
            extra = f"  -> {s16(raw) / 100.0:.1f} °C"
        print(f"  0x{reg:02X}: 0x{raw:04X} ({s16(raw):>7}) "
              f"{name:<9}{extra}")
    return 0


def cmd_zero(args):
    """Kalibrasi titik nol: Angle Reference (0x01=0x0008) sesuai dokumentasi."""
    if not args.yes:
        print("PERINGATAN: kalibrasi nol akan mengubah penyimpanan sensor.\n"
              "  Pastikan unit & sayap SEJAJAR di permukaan DATAR, lalu jalankan:\n"
              "  python3 scripts/scan_modbus.py zero --addr 0x50 --yes")
        return 1
    inst = make_instrument(args.port, args.baud, args.addr, args.timeout)
    print(f"Sebelum: {fmt_angles(read_angles(inst))}")
    print("Kirim ANGLE_REFERENCE (0x01 = 0x0008) …")
    inst.write_register(REG_CMD, CMD_ANGLE_REFERENCE, functioncode=6)
    time.sleep(0.3)
    if args.save:
        print("Kirim SAVE (0x00 = 0x0000) …")
        save(inst)
    after = read_angles(inst)
    print(f"Sesudah: {fmt_angles(after)}")
    if max(abs(v) for v in after) > 0.5:
        print("⚠ nilai belum mendekati0 — unit mungkin tidak datar / sumbu "
              "berbeda. Ulangi di permukaan datar.")
        return 1
    print("✔ Kalibrasi nol selesai.")
    return 0


def cmd_zreset(args):
    inst = make_instrument(args.port, args.baud, args.addr, args.timeout)
    print("Kirim Z_AXIS_ZERO (0x01 = 0x0004) …")
    inst.write_register(REG_CMD, CMD_Z_ZERO, functioncode=6)
    time.sleep(0.3)
    print(f"Sudut sekarang: {fmt_angles(read_angles(inst))}")
    return 0


def cmd_factory(args):
    if not args.yess:
        print("Konfirmasi dulu: tambahkan --yes (kembalikan setelan pabrik).")
        return 1
    inst = make_instrument(args.port, args.baud, args.addr, args.timeout)
    print("Kirim FACTORY RESET (0x00 = 0x0001) …")
    inst.write_register(REG_SAVE, 0x0001, functioncode=6)
    time.sleep(0.5)
    print("Selesai — alamat/konfigurasi kembali ke default pabrik.")
    return 0


def cmd_set_addr(args):
    if not args.yes:
        print("Tambahkan --yes untuk mengubah alamat (0x00–0x7F).")
        return 1
    inst = make_instrument(args.port, args.baud, args.addr, args.timeout)
    unlock(inst)
    inst.write_register(REG_ADDR, args.new_addr, functioncode=6)
    save(inst)
    print(f"✔ Alamat device diubah: 0x{args.addr:02X} -> 0x{args.new_addr:02X}")
    print("  Cabut-lpas daya sensor agar alamat baru aktif, lalu verifikasi "
          f"dengan: scan  atau  read --addr 0x{args.new_addr:02X}")
    return 0


def cmd_set_baud(args):
    if not args.yes:
        print("Tambahkan --yes untuk mengubah baud.\n"
              "  Kode baud (register0x04): nilai default terbaca lewat 'read'.\n"
              "  Konfirmasi pemetaan kode ke datasheet sebelum menulis.")
        return 1
    inst = make_instrument(args.port, args.baud, args.addr, args.timeout)
    unlock(inst)
    inst.write_register(REG_BAUD, args.code, functioncode=6)
    save(inst)
    print(f"✔ Baud code diubah menjadi {args.code} — restart sensor, "
          "lalu sambung ulang dengan baud baru.")
    return 0


# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(
        description="Test sensor WitMotion SINDT-485 (protokol WT901C-485)",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__.split("Penggunaan")[1] if "Penggunaan" in __doc__ else None,
    )
    ap.add_argument("--port", default="/dev/serial0",
                    help="port serial (Pi: /dev/serial0, Windows: COM5)")
    ap.add_argument("--baud", type=int, default=38400)
    ap.add_argument("--timeout", type=float, default=0.15)
    ap.add_argument("--debug", action="store_true",
                    help="tampilkan frame Modbus (minimalmodbus debug)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("scan", help="pindai alamat Modbus0x01-0x7F")

    p = sub.add_parser("read", help="baca sudut + konfigurasi (kontinu)")
    p.add_argument("--addr", type=lambda v: int(v, 0), default=None,
                   help="0x50 / 0x51 / 0x52 (default: ketiganya)")
    p.add_argument("--once", action="store_true")
    p.add_argument("--interval", type=float, default=0.2)

    p = sub.add_parser("stress", help="uji rate & latensi poll3 sensor")
    p.add_argument("--seconds", type=float, default=10)

    p = sub.add_parser("raw", help="dump mentah register0x30-0x4F")
    p.add_argument("--addr", type=lambda v: int(v, 0), default=0x50)

    p = sub.add_parser("zero", help="kalibrasi nol sudut (Angle Reference)")
    p.add_argument("--addr", type=lambda v: int(v, 0), default=0x50)
    p.add_argument("--yes", action="store_true")
    p.add_argument("--save", action="store_true",
                   help="kirim juga SAVE (0x00=0) setelah kalibrasi")

    p = sub.add_parser("zreset", help="Z-axis zero (0x01=0x0004)")
    p.add_argument("--addr", type=lambda v: int(v, 0), default=0x50)

    p = sub.add_parser("factory-reset", help="kembalikan setelan pabrik")
    p.add_argument("--addr", type=lambda v: int(v, 0), default=0x50)
    p.add_argument("--yes", action="store_true")

    p = sub.add_parser("set-addr", help="ubah alamat device (0x00-0x7F)")
    p.add_argument("--addr", type=lambda v: int(v, 0), default=0x50)
    p.add_argument("--new-addr", type=lambda v: int(v, 0), required=True)
    p.add_argument("--yes", action="store_true")

    p = sub.add_parser("set-baud", help="ubah kode baud (register0x04)")
    p.add_argument("--addr", type=lambda v: int(v, 0), default=0x50)
    p.add_argument("--code", type=int, required=True)
    p.add_argument("--yes", action="store_true")

    args = ap.parse_args()
    handler = {
        "scan": cmd_scan,
        "read": cmd_read,
        "stress": cmd_stress,
        "raw": cmd_raw,
        "zero": cmd_zero,
        "zreset": cmd_zreset,
        "factory-reset": cmd_factory,
        "set-addr": cmd_set_addr,
        "set-baud": cmd_set_baud,
    }[args.cmd]
    try:
        sys.exit(handler(args))
    except Exception as e:
        print(f"ERROR: {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()
