import { Controller, Get, Header, Res } from '@nestjs/common';
import { Response } from 'express';
import { join } from 'path';

/**
 * Penyajian halaman tampilan realtime tanpa dependensi tambahan
 * (tanpa @nestjs/serve-static) — satu file HTML statis.
 *
 *  GET /dashboard  → public/dashboard.html (tanpa cache)
 *
 * Halaman mempoll `GET /api/sensors` tiap 1 detik; tidak ada hubungannya
 * dengan loop kontrol 20 ms maupun buffer telemetri.
 */
@Controller()
export class DashboardController {
  @Get('dashboard')
  @Header('Cache-Control', 'no-store')
  serveDashboard(@Res() res: Response): void {
    // __dirname = dist/modules/telemetry (atau src/modules/telemetry saat test)
    // → naik 3 tingkat = root proyek
    res.sendFile(join(__dirname, '..', '..', '..', 'public', 'dashboard.html'));
  }
}
