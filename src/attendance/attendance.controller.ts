import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AttendanceService } from './attendance.service';
import {
  AdminAttendanceQueryDto,
  AttendanceCorrectionDto,
  AttendanceHistoryQueryDto,
  CheckInOutDto,
} from './dto/attendance.dto';

@ApiTags('Attendance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  @Post('check-in')
  checkIn(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @CurrentUser() user: any,
    @Body() dto: CheckInOutDto,
  ) {
    return this.attendanceService.checkIn(companyId, employeeId, dto, user?.sub || user?.id, user?.email);
  }

  @Post('check-out')
  checkOut(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @CurrentUser() user: any,
    @Body() dto: CheckInOutDto,
  ) {
    return this.attendanceService.checkOut(employeeId, dto, companyId, user?.sub || user?.id, user?.email);
  }

  @Get('my-attendance/today')
  getMyToday(@CurrentUser('employeeId') employeeId: string | null | undefined) {
    return this.attendanceService.getMyToday(employeeId);
  }

  @Get('my-attendance/history')
  getMyHistory(
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @Query() query: AttendanceHistoryQueryDto,
  ) {
    return this.attendanceService.getMyHistory(employeeId, query);
  }

  @Get('admin/summary')
  getAdminSummary(
    @CurrentUser('companyId') companyId: string,
    @Query('date') date?: string,
  ) {
    return this.attendanceService.getAdminSummary(companyId, date);
  }

  @Get('admin/all')
  getAdminAll(
    @CurrentUser('companyId') companyId: string,
    @Query() query: AdminAttendanceQueryDto,
  ) {
    return this.attendanceService.getAdminAll(companyId, query);
  }

  @Patch('admin/:id/correction')
  correctAttendance(
    @CurrentUser('companyId') companyId: string,
    @Param('id') id: string,
    @Body() dto: AttendanceCorrectionDto,
  ) {
    return this.attendanceService.correctAttendance(companyId, id, dto);
  }
}
