import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreatePayrollDto, RunMonthlyPayrollDto, UpdatePayrollDto } from './dto/payroll.dto';
import { PayrollService } from './payroll.service';

function isHrOrAdminRole(role: string | undefined): boolean {
  const r = (role || '').trim().toUpperCase().replace(/\s+/g, '_');
  return ['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN', 'COMPANY_ADMIN', 'HR_MANAGER', 'HR'].includes(r);
}

@ApiTags('Payroll')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('payroll')
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

  @Get()
  listByMonth(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Query('month') month?: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can view payroll');
    }
    return this.payrollService.listByMonth(companyId, month);
  }

  @Post('manual')
  createManual(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Body() dto: CreatePayrollDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can create payroll entries');
    }
    return this.payrollService.createManual(companyId, dto, userId);
  }

  @Patch(':id')
  updateRecord(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
    @Body() dto: UpdatePayrollDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can edit payroll entries');
    }
    return this.payrollService.updateRecord(companyId, id, dto);
  }

  @Post('run')
  runMonthlyPayroll(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Body() dto: RunMonthlyPayrollDto,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can run monthly payroll');
    }
    return this.payrollService.runMonthlyPayroll(companyId, dto.month);
  }

  @Patch(':id/approve')
  approveRecord(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can approve payroll');
    }
    return this.payrollService.approveRecord(companyId, userId, id);
  }

  @Patch(':id/disburse')
  disburseRecord(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can disburse payroll');
    }
    return this.payrollService.disburseRecord(companyId, id);
  }
}
