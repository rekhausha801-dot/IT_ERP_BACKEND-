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

function isAdminOrFinanceRole(role: string | undefined): boolean {
  const r = (role || '').trim().toUpperCase().replace(/\s+/g, '_');
  return ['SUPER_ADMIN', 'SUPERADMIN', 'ADMIN', 'COMPANY_ADMIN', 'FINANCE', 'FINANCE_MANAGER'].includes(r);
}

function canMarkPayrollPaidRole(role: string | undefined): boolean {
  return isAdminOrFinanceRole(role) || isHrOrAdminRole(role);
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

  @Patch('row/:employeeId/override')
  overrideValues(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('employeeId') employeeId: string,
    @Body() body: {
      month: string;
      lopAmount?: number | null;
      earnedSalary?: number | null;
      pfDeduction?: number | null;
      esiDeduction?: number | null;
      reason: string;
    },
  ) {
    if (!isHrOrAdminRole(role) && !isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only HR, Admin or Finance can edit payroll values');
    }
    return this.payrollService.overridePayrollValues(companyId, userId, employeeId, body);
  }

  @Patch('row/:employeeId/reset-override')
  resetOverride(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('employeeId') employeeId: string,
    @Body() body: { month: string },
  ) {
    if (!isHrOrAdminRole(role) && !isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only HR, Admin or Finance can reset payroll values');
    }
    return this.payrollService.resetPayrollOverride(companyId, userId, employeeId, body);
  }

  @Get('row/:employeeId')
  getRowForm(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('employeeId') employeeId: string,
    @Query('month') month: string,
  ) {
    if (!isHrOrAdminRole(role) && !isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only HR, Admin or Finance can view payroll edit form');
    }
    return this.payrollService.getPayrollRowForm(companyId, employeeId, month);
  }

  @Patch('row/:employeeId/save-draft')
  saveRowDraft(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('employeeId') employeeId: string,
    @Body() body: any,
  ) {
    if (!isHrOrAdminRole(role) && !isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only HR, Admin or Finance can save payroll draft');
    }
    return this.payrollService.savePayrollRowDraft(companyId, userId, employeeId, body);
  }

  @Patch('row/:employeeId/finalize')
  finalizeRow(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('employeeId') employeeId: string,
    @Body() body: any,
  ) {
    if (!isHrOrAdminRole(role) && !isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only HR, Admin or Finance can finalize payroll');
    }
    return this.payrollService.finalizePayrollRow(companyId, userId, employeeId, body);
  }

  @Get('months-summary')
  getMonthsSummary(@CurrentUser('companyId') companyId: string) {
    return this.payrollService.getAllMonthsSummary(companyId);
  }

  @Post('advances')
  createAdvance(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Body() body: any,
  ) {
    if (!isHrOrAdminRole(role) && !isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only HR, Admin or Finance can create employee advances');
    }
    return this.payrollService.createEmployeeAdvance(companyId, userId, body);
  }

  @Patch('row/:employeeId')
  editRow(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('employeeId') employeeId: string,
    @Body() body: any,
  ) {
    if (!isHrOrAdminRole(role) && !isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Not authorized to edit payroll');
    }
    return this.payrollService.editPayrollRow(companyId, userId, isAdminOrFinanceRole(role), employeeId, body);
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

  @Post('recalculate-drafts')
  recalculateDrafts(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Body() body: { month?: string },
  ) {
    if (!isHrOrAdminRole(role) && !isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only HR, Admin, or Finance can recalculate drafts');
    }
    if (!body?.month) {
      throw new BadRequestException('month is required');
    }
    return this.payrollService.recalculateDraftsForCompany(companyId, body.month);
  }

  @Post('run')
  runMonthlyPayroll(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Body() dto: RunMonthlyPayrollDto & { employeeIds?: string[] },
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can run monthly payroll');
    }
    return this.payrollService.runMonthlyPayroll(companyId, dto.month, dto.employeeIds, userId);
  }

  @Patch(':id/recalculate')
  recalculateRecord(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isHrOrAdminRole(role)) {
      throw new ForbiddenException('Only HR or Admin can recalculate payroll');
    }
    return this.payrollService.recalculateRecord(companyId, id);
  }

  @Patch(':id/approve')
  approveRecord(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only Admin or Finance can approve payroll');
    }
    return this.payrollService.approveRecord(companyId, userId, id);
  }

  @Patch('row/:employeeId/mark-paid')
  markRowAsPaid(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('employeeId') employeeId: string,
    @Body() body: { month: string; paymentDate?: string; transactionRef?: string },
  ) {
    if (!canMarkPayrollPaidRole(role)) {
      throw new ForbiddenException('Only Admin, Finance, or HR can mark payroll as Paid');
    }
    return this.payrollService.markRowAsPaid(companyId, userId, employeeId, body);
  }

  @Patch(':id/revert-draft')
  revertTestPaidToDraft(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!canMarkPayrollPaidRole(role)) {
      throw new ForbiddenException('Only Admin, Finance, or HR can revert test-paid payroll');
    }
    return this.payrollService.revertTestPaidToDraft(companyId, userId, id);
  }

  @Patch(':id/reference')
  updatePaymentReference(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
    @Body() body: { transactionRef?: string },
  ) {
    if (!canMarkPayrollPaidRole(role)) {
      throw new ForbiddenException('Only Admin, Finance, or HR can update payment reference');
    }
    return this.payrollService.updatePaymentReference(companyId, userId, id, body.transactionRef);
  }

  @Patch(':id/disburse')
  disburseRecord(
    @CurrentUser('companyId') companyId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('roleName') role: string,
    @Param('id') id: string,
  ) {
    if (!isAdminOrFinanceRole(role)) {
      throw new ForbiddenException('Only Admin or Finance can disburse payroll');
    }
    return this.payrollService.disburseRecord(companyId, id, userId);
  }
}
