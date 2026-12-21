import { Module } from '@nestjs/common';
import { ActuatorModule } from '../actuator/actuator.module';
import { InclinometerService } from './inclinometer.service';

@Module({
  imports: [ActuatorModule],
  providers: [InclinometerService],
  exports: [InclinometerService],
})
export class InclinometerModule {}
