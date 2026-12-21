import { Module } from '@nestjs/common';
import { ActuatorService } from './actuator.service';

@Module({
  providers: [ActuatorService],
  exports: [ActuatorService],
})
export class ActuatorModule {}
