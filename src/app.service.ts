import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHello(): string {
    return 'VAT Boom Sprayer — Automatic Boom Leveling API (3x SINDT-RS485)';
  }
}
