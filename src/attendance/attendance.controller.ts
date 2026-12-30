import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  Sse,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createReadStream, existsSync, mkdirSync } from 'fs';
import { extname, join } from 'path';
import type { Response } from 'express';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { diskStorage } = require('multer');
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AttendanceService } from './attendance.service';
import {
  AttendanceAlertsService,
  AttendanceActionType,
} from './attendance-alerts.service';
import { MissingPunchService } from './missing-punch.service';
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
    private readonly missingPunchService: MissingPunchService,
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
  getAlerts(
    @CurrentUser() user: any,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    if (!this.isHrOrAdmin(user)) {
      return [];
    }
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    return this.alertsService.getAlerts(user.companyId, safeLimit, safeOffset);
  }

  @Patch('alerts/read-all')
  markAllAlertsRead(@CurrentUser() user: any) {
    return this.alertsService.markAllAsRead(user.companyId, user.id);
  }

  @Patch('alerts/:id/read')
  markAlertRead(@CurrentUser() user: any, @Param('id') id: string) {
    return this.alertsService.markAsRead(user.companyId, id, user.id);
  }

  @Post('missing-punch')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req: any, _file: any, cb: any) => {
          const dir = join(process.cwd(), 'uploads', 'missing-punch-attachments');
          mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req: any, file: any, cb: any) => {
          cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${extname(file.originalname)}`);
        },
      }),
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req: any, file: any, cb: any) => {
        if (!/\.(pdf|doc|docx|jpg|jpeg|png)$/i.test(file.originalname)) {
          return cb(new BadRequestException('Only PDF, DOC, DOCX, JPG, JPEG, PNG files are allowed'), false);
        }
        cb(null, true);
      },
    }),
  )
  submitMissingPunch(
    @CurrentUser() user: any,
    @UploadedFile() file: { originalname: string; filename: string } | undefined,
    @Body() body: { reasonCategory: string; explanation: string; date?: string },
  ) {
    return this.missingPunchService.submitReason(user, body, file);
  }

  @Get('missing-punch')
  getMissingPunchRequests(@CurrentUser() user: any) {
    return this.missingPunchService.getAllForHr(user);
  }

  @Post('missing-punch/:id/remind')
  remindMissingPunch(@CurrentUser() user: any, @Param('id') id: string) {
    return this.missingPunchService.remind(user, id);
  }

  @Patch('missing-punch/:id/approve')
  approveMissingPunch(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: { correctedPunchOut: string; hrRemarks?: string },
  ) {
    return this.missingPunchService.approve(user, id, body.correctedPunchOut, body.hrRemarks);
  }

  @Patch('missing-punch/:id/reject')
  rejectMissingPunch(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: { hrRemarks: string },
  ) {
    return this.missingPunchService.reject(user, id, body.hrRemarks);
  }

  @Get('missing-punch/:id/attachment')
  async downloadMissingPunchAttachment(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const req = await this.missingPunchService.getAttachment(user, id);
    const filePath = join(process.cwd(), req.attachmentUrl!);
    if (!existsSync(filePath)) {
      throw new NotFoundException('Attachment file not found on disk');
    }
    res.set({
      'Content-Disposition': `inline; filename="${encodeURIComponent(req.attachmentName || 'attachment')}"`,
    });
    return new StreamableFile(createReadStream(filePath));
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
    } else if (
      ['break_start', 'break_end', 'lunch_start', 'lunch_end', 'ot_in', 'ot_out'].includes(action)
    ) {
      result = await this.attendanceService.recordBreakOrOt(
        user.companyId,
        user.employeeId,
        action,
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
  async checkIn(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @CurrentUser() user: any,
    @Body() dto: CheckInOutDto,
  ) {
    const result: any = await this.attendanceService.checkIn(companyId, employeeId, dto, user?.sub || user?.id, user?.email);
    const empName =
      `${result?.employee?.name || result?.employee?.firstName || user?.firstName || user?.email?.split('@')[0] || 'Employee'}`.trim();
    const empCode = result?.employee?.employeeCode || user?.employeeCode || 'EMP';
    const empId = result?.employeeId || employeeId || user?.id;
    await this.alertsService.createAndEmit({
      companyId: companyId || user?.companyId,
      employeeId: empId,
      employeeCode: empCode,
      employeeName: empName,
      action: 'punch_in',
      isLate: result?.status === 'LATE',
    });
    return result;
  }

  @Post('check-out')
  async checkOut(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @CurrentUser() user: any,
    @Body() dto: CheckInOutDto,
  ) {
    const result: any = await this.attendanceService.checkOut(employeeId, dto, companyId, user?.sub || user?.id, user?.email);
    const empName =
      `${result?.employee?.name || result?.employee?.firstName || user?.firstName || user?.email?.split('@')[0] || 'Employee'}`.trim();
    const empCode = result?.employee?.employeeCode || user?.employeeCode || 'EMP';
    const empId = result?.employeeId || employeeId || user?.id;
    await this.alertsService.createAndEmit({
      companyId: companyId || user?.companyId,
      employeeId: empId,
      employeeCode: empCode,
      employeeName: empName,
      action: 'punch_out',
      isLate: false,
    });
    return result;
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

  @Get('hr-register')
  getHrRegister(
    @CurrentUser('companyId') companyId: string,
    @Query('date') date?: string,
    @Query('search') search?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.attendanceService.getHrRegister(companyId, { date, search, departmentId });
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
