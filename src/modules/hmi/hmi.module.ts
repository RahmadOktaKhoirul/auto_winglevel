import { Module } from '@nestjs/common';
import { HmiService } from './hmi.service';

@Module({
  providers: [HmiService],
  exports: [HmiService],
})
export class HmiModule {}
