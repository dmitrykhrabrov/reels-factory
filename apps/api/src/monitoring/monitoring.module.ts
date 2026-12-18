import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { InternalMonitoringController } from './internal-monitoring.controller';
import { MonitoringAuthService } from './monitoring-auth.service';
import { MonitoringController } from './monitoring.controller';
import { MonitoringService } from './monitoring.service';

@Module({
  imports: [AuthModule],
  controllers: [MonitoringController, InternalMonitoringController],
  providers: [MonitoringService, MonitoringAuthService],
  exports: [MonitoringService, MonitoringAuthService],
})
export class MonitoringModule {}
