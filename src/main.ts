import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks(); // pastikan relay OFF saat proses berhenti

  const port = app.get(ConfigService).get<number>('app.port') ?? 3001;
  await app.listen(port, '0.0.0.0');
  Logger.log(`API berjalan di http://0.0.0.0:${port}`, 'Bootstrap');
}

void bootstrap();
