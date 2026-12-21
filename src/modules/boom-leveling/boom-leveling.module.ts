import { Module } from '@nestjs/common';
import { ActuatorModule } from '../actuator/actuator.module';
import { HmiModule } from '../hmi/hmi.module';
import { InclinometerModule } from '../inclinometer/inclinometer.module';
import { BoomLevelingService } from './boom-leveling.service';

@Module({
  imports: [InclinometerModule, ActuatorModule, HmiModule],
  providers: [BoomLevelingService],
  exports: [BoomLevelingService],
})
export class BoomLevelingModule {}
