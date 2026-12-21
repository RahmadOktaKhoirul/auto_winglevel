import { Global, Module } from '@nestjs/common';
import { BoomLevelingModule } from '../boom-leveling/boom-leveling.module';
import { HmiModule } from '../hmi/hmi.module';
import { TelemetryController } from './telemetry.controller';
import { TelemetryService } from './telemetry.service';

/**
 * @Global — TelemetryService dipakai BoomLevelingService tanpa impor silang
 * (mencegah circular module: TelemetryModule → BoomLevelingModule).
 */
@Global()
@Module({
  imports: [BoomLevelingModule, HmiModule],
  controllers: [TelemetryController],
  providers: [TelemetryService],
  exports: [TelemetryService],
})
export class TelemetryModule {}
