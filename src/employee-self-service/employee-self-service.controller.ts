import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { diskStorage } = require('multer');
import * as fs from 'fs';
import * as path from 'path';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ApplyLeaveDto, AssignEmployeeQuotasDto, AssignLeaveQuotaDto, CreateHolidayDto, PublishHolidaysDto, RejectLeaveDto, UpdateHolidayDto } from './dto/employee-self-service.dto';
import { EmployeeSelfServiceService } from './employee-self-service.service';

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx']);
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads', 'leaves');

function isHrOrAdminRole(role: string | undefined): boolean {
  const r = (role || '').trim().toUpperCase().replace(/\s+/g, '_');
  return ['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN', 'COMPANY_ADMIN', 'HR_MANAGER', 'HR'].includes(r);
}

@ApiTags('Employee Self Service')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('employee')
export class EmployeeSelfServiceController {
  constructor(
    private readonly employeeSelfService: EmployeeSelfServiceService,
  ) {}

  @Get('dashboard')
  getDashboard(
    @CurrentUser('id') userId: string,
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
  ) {
    return this.employeeSelfService.getDashboardSummary(
      userId,
      companyId,
      employeeId,
    );
  }

  @Get('leaves')
  getLeaves(@CurrentUser('employeeId') employeeId: string | null | undefined) {
    return this.employeeSelfService.getLeaves(employeeId);
  }

  @Get('leaves/balances')
  getLeaveBalances(
    @CurrentUser('employeeId') employeeId: string | null | undefined,
  ) {
    return this.employeeSelfService.getLeaveBalances(employeeId);
  }

  @Get('leaves/all')
  getAllCompanyLeaves(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can view all leave requests');
    }
    return this.employeeSelfService.getAllCompanyLeaves(companyId);
  }

  @Get('leaves/overview')
  getEmployeesLeaveOverview(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Query('year') year?: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can view employee leave overview');
    }
    const parsedYear = year ? Number(year) : new Date().getUTCFullYear();
    return this.employeeSelfService.getEmployeesLeaveOverview(
      companyId,
      Number.isFinite(parsedYear) ? parsedYear : new Date().getUTCFullYear(),
    );
  }

  @Post('leaves/quotas')
  assignLeaveQuotas(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Body() dto: AssignLeaveQuotaDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can assign leave quotas');
    }
    return this.employeeSelfService.assignLeaveQuotas(companyId, userId, dto);
  }

  @Post('leaves/quotas/employee')
  assignEmployeeQuotas(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Body() dto: AssignEmployeeQuotasDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can assign leave quotas');
    }
    return this.employeeSelfService.assignEmployeeQuotas(companyId, userId, dto);
  }

  @Post('leaves/apply')
  @UseInterceptors(
    FileInterceptor('document', {
      storage: diskStorage({
        destination: (_req: any, _file: any, cb: any) => {
          fs.mkdirSync(UPLOAD_DIR, { recursive: true });
          cb(null, UPLOAD_DIR);
        },
        filename: (_req: any, file: any, cb: any) => {
          const ext = path.extname(file.originalname).toLowerCase();
          const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
          cb(null, unique);
        },
      }),
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (!ALLOWED_EXTENSIONS.has(ext)) {
          return cb(
            new BadRequestException(
              'Invalid file type. Allowed: PDF, JPG, JPEG, PNG, DOC, DOCX',
            ),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  applyLeave(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @Body() dto: ApplyLeaveDto,
    @UploadedFile()
    file?: { originalname: string; filename: string; path: string },
  ) {
    return this.employeeSelfService.applyLeave(companyId, employeeId, dto, file);
  }

  @Post('leaves/:id/cancel')
  cancelLeave(
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @Param('id') id: string,
  ) {
    return this.employeeSelfService.cancelLeave(employeeId, id);
  }

  @Patch('leaves/:id/approve')
  approveLeave(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can approve leave requests');
    }
    return this.employeeSelfService.approveLeave(
      companyId,
      userId,
      employeeId,
      id,
    );
  }

  @Patch('leaves/:id/reject')
  rejectLeave(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
    @Body() dto: RejectLeaveDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can reject leave requests');
    }
    return this.employeeSelfService.rejectLeave(
      companyId,
      userId,
      employeeId,
      id,
      dto.reason,
    );
  }

  @Get('leaves/:id/document')
  async getLeaveDocument(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('employeeId') employeeId: string | null | undefined,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const doc = await this.employeeSelfService.getLeaveDocument(
      companyId,
      employeeId,
      isHrOrAdminRole(role),
      id,
    );
    return res.sendFile(doc.filePath);
  }

  @Get('holidays')
  getCompanyHolidays(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
  ) {
    return this.employeeSelfService.getCompanyHolidays(
      companyId,
      isHrOrAdminRole(role),
    );
  }

  @Post('holidays')
  createHolidayDraft(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Body() dto: CreateHolidayDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can create holidays');
    }
    return this.employeeSelfService.createHolidayDraft(companyId, userId, dto);
  }

  @Patch('holidays/:id')
  updateHolidayDraft(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
    @Body() dto: UpdateHolidayDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can update holidays');
    }
    return this.employeeSelfService.updateHolidayDraft(companyId, id, dto);
  }

  @Delete('holidays/:id')
  deleteHolidayDraft(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can delete holidays');
    }
    return this.employeeSelfService.deleteHolidayDraft(companyId, id);
  }

  @Post('holidays/publish')
  publishHolidays(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Body() dto: PublishHolidaysDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can publish holidays');
    }
    return this.employeeSelfService.publishHolidays(companyId, dto);
  }

  @Get('salary-finance')
  getSalaryFinance(
    @CurrentUser('employeeId') employeeId: string | null | undefined,
  ) {
    return this.employeeSelfService.getSalaryFinance(employeeId);
  }
}
