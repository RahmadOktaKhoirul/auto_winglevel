import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableShutdownHooks(); // pastikan relay OFF saat proses berhenti

  // Aset statis halaman /dashboard (model.png, boom_*.png) — tanpa dependensi
  // tambahan (express.static bawaan platform-express).
  app.useStaticAssets(join(__dirname, '..', 'public'), {
    index: false,
    maxAge: '1h',
  });

  const port = app.get(ConfigService).get<number>('app.port') ?? 3001;
  await app.listen(port, '0.0.0.0');
  Logger.log(`API berjalan di http://0.0.0.0:${port}`, 'Bootstrap');
}

void bootstrap();
