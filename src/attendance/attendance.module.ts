import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AttendanceAlertsService } from './attendance-alerts.service';
import { MissingPunchService } from './missing-punch.service';

@Module({
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendanceAlertsService, MissingPunchService],
  exports: [AttendanceService, AttendanceAlertsService, MissingPunchService],
})
export class AttendanceModule {}
