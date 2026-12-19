import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AttendanceService } from './attendance.service';
import {
  AttendanceAlertsService,
  AttendanceActionType,
} from './attendance-alerts.service';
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
  private readonly recentPunches = new Map<string, number>();

  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly alertsService: AttendanceAlertsService,
  ) {}

  private isHrOrAdmin(user: any): boolean {
    const role = String(user?.roleName || user?.role?.name || user?.role || '')
      .toUpperCase()
      .replace(/[\s-]+/g, '_');
    return (
      user?.isSuperAdmin === true ||
      user?.role?.isSuperAdmin === true ||
      ['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN', 'HR_MANAGER', 'HR'].includes(role)
    );
  }

  @Sse('alerts/stream')
  streamAlerts(@CurrentUser() user: any) {
    if (!this.isHrOrAdmin(user)) {
      throw new ForbiddenException('Only HR/Admin can subscribe to attendance alerts');
    }
    return this.alertsService.streamForCompany(user.companyId);
  }

  @Get('alerts')
  getAlerts(@CurrentUser() user: any) {
    if (!this.isHrOrAdmin(user)) {
      return [];
    }
    return this.alertsService.getAlerts(user.companyId);
  }

  @Patch('alerts/read-all')
  markAllAlertsRead(@CurrentUser() user: any) {
    return this.alertsService.markAllAsRead(user.companyId, user.id);
  }

  @Patch('alerts/:id/read')
  markAlertRead(@CurrentUser() user: any, @Param('id') id: string) {
    return this.alertsService.markAsRead(user.companyId, id, user.id);
  }

  @Post('punch')
  async punchAction(
    @CurrentUser() user: any,
    @Body() body: { action: AttendanceActionType; location?: string; notes?: string },
  ) {
    const action = body?.action;
    if (!action) {
      throw new BadRequestException('action is required');
    }
    const dedupKey = `${user.id}:${action}`;
    const lastTs = this.recentPunches.get(dedupKey) || 0;
    if (Date.now() - lastTs < 30000) {
      throw new BadRequestException('Duplicate action ignored within 30 seconds');
    }
    this.recentPunches.set(dedupKey, Date.now());

    let result: any = { ok: true, action };
    if (action === 'punch_in') {
      result = await this.attendanceService.checkIn(
        user.companyId,
        user.employeeId,
        { location: body.location, notes: body.notes },
        user?.sub || user?.id,
        user?.email,
      );
    } else if (action === 'punch_out') {
      result = await this.attendanceService.checkOut(
        user.employeeId,
        { location: body.location, notes: body.notes },
        user.companyId,
        user?.sub || user?.id,
        user?.email,
      );
    }

    const empName =
      `${result?.employee?.firstName || user?.firstName || user?.email?.split('@')[0] || 'Employee'}`.trim();
    const empCode = result?.employee?.employeeCode || user?.employeeCode || 'EMP';
    const empId = result?.employeeId || user?.employeeId || user?.id;

    await this.alertsService.createAndEmit({
      companyId: user.companyId,
      employeeId: empId,
      employeeCode: empCode,
      employeeName: empName,
      action,
      isLate: result?.status === 'LATE',
    });

    return result;
  }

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
