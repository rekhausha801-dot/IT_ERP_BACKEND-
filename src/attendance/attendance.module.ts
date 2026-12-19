import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceAlertsService } from './attendance-alerts.service';

@Module({
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendanceAlertsService],
  exports: [AttendanceService, AttendanceAlertsService],
})
export class AttendanceModule {}
