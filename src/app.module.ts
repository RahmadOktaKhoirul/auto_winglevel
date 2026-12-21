import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ActuatorModule } from './modules/actuator/actuator.module';
import { BoomLevelingModule } from './modules/boom-leveling/boom-leveling.module';
import { HmiModule } from './modules/hmi/hmi.module';
import { InclinometerModule } from './modules/inclinometer/inclinometer.module';
import { MqttModule } from './modules/mqtt/mqtt.module';
import { TelemetryModule } from './modules/telemetry/telemetry.module';
import configuration from './shared/configuration/configuration';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env'],
      load: [configuration],
    }),
    MqttModule, // @Global
    ActuatorModule,
    HmiModule,
    InclinometerModule,
    BoomLevelingModule,
    TelemetryModule, // @Global (menyediakan TelemetryService + REST /api)
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
