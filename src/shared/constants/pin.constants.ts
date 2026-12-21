/**
 * Peta pin BCM Raspberry Pi 4 (lihat PLAN_NESTJS.md §4).
 * Catatan:
 *  - GPIO0/1 (ID EEPROM HAT) & GPIO2/3 (I2C) JANGAN dipakai.
 *  - GPIO34-39 hanya input.
 *  - E-Stop: kontak NC + pull-up eksternal; pemutusan koil = sirkuit hardware.
 */
export const PINS = {
  // UART ke HAT RS485 (dipakai oleh HAT; matikan serial console dulu!)
  RS485_TX: 14,
  RS485_RX: 15,
  RS485_RTS: 17, // hanya bila HAT butuh kontrol arah manual

  // Relay solenoid (4 koil: kiri/kanan x naik/turun)
  RELAY_L_UP: 18,
  RELAY_L_DOWN: 23,
  RELAY_R_UP: 24,
  RELAY_R_DOWN: 25,

  // HMI kabin
  BTN_AUTO: 5, // aktif LOW, pull-up internal, debounce 20 ms
  BTN_MANUAL: 6, // aktif LOW
  ESTOP: 26, // pantau kontak NC (pemutusan tetap hardware)
  ESTOP_ACTIVE_LEVEL: 1, // 1 = terbuka = ditekan (NC ke GND + pull-up)
  LED_RUN: 13,
  LED_ALARM: 19,
  BUZZER: 12,
} as const;
