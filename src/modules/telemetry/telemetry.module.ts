import { Global, Module } from '@nestjs/common';
import { ActuatorModule } from '../actuator/actuator.module';
import { BoomLevelingModule } from '../boom-leveling/boom-leveling.module';
import { HmiModule } from '../hmi/hmi.module';
import { InclinometerModule } from '../inclinometer/inclinometer.module';
import { DashboardController } from './dashboard.controller';
import { TelemetryController } from './telemetry.controller';
import { TelemetryService } from './telemetry.service';

/**
 * @Global — TelemetryService dipakai BoomLevelingService tanpa impor silang
 * (mencegah circular module: TelemetryModule → BoomLevelingModule).
 */
@Global()
@Module({
  imports: [BoomLevelingModule, HmiModule, InclinometerModule, ActuatorModule],
  controllers: [TelemetryController, DashboardController],
  providers: [TelemetryService],
  exports: [TelemetryService],
})
export class TelemetryModule {}
