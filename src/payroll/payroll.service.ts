import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePayrollDto, UpdatePayrollDto } from './dto/payroll.dto';

function computeTotals(dto: Partial<CreatePayrollDto>) {
  const basicSalary = Number(dto.basicSalary || 0);
  const hra = Number(dto.hra || 0);
  const allowances = Number(dto.allowances || 0);
  const overtimePay = Number(dto.overtimePay || 0);
  const bonus = Number(dto.bonus || 0);
  const grossSalary = basicSalary + hra + allowances + overtimePay + bonus;

  const pfDeduction = Number(dto.pfDeduction || 0);
  const esiDeduction = Number(dto.esiDeduction || 0);
  const tdsDeduction = Number(dto.tdsDeduction || 0);
  const lopDeduction = Number(dto.lopDeduction || 0);
  const otherDeductions = Number(dto.otherDeductions || 0);
  const totalDeductions =
    pfDeduction + esiDeduction + tdsDeduction + lopDeduction + otherDeductions;

  const netPayable = Math.max(0, grossSalary - totalDeductions);
  return {
    basicSalary,
    hra,
    allowances,
    overtimePay,
    bonus,
    grossSalary,
    pfDeduction,
    esiDeduction,
    tdsDeduction,
    lopDeduction,
    otherDeductions,
    totalDeductions,
    netPayable,
  };
}

@Injectable()
export class PayrollService {
  constructor(private readonly prisma: PrismaService) {}

  async listByMonth(companyId: string, month?: string) {
    const records = await (this.prisma as any).payrollRecord.findMany({
      where: {
        companyId,
        ...(month && month !== 'all' ? { month } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    const empIds = Array.from(new Set(records.map((r: any) => r.employeeId))) as string[];
    const employees = empIds.length > 0
      ? await this.prisma.employee.findMany({
          where: { id: { in: empIds } },
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
          },
        })
      : [];
    const empMap = new Map(employees.map((e) => [e.id, e]));

    return records.map((r: any) => {
      const emp = empMap.get(r.employeeId);
      const name = emp
        ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode
        : 'Employee';
      return {
        ...r,
        empId: emp?.employeeCode || r.employeeId,
        name,
        department: emp?.department?.name || '--',
      };
    });
  }

  async createManual(companyId: string, dto: CreatePayrollDto) {
    const existing = await (this.prisma as any).payrollRecord.findUnique({
      where: {
        companyId_employeeId_month: {
          companyId,
          employeeId: dto.employeeId,
          month: dto.month,
        },
      },
    });
    if (existing) {
      throw new ConflictException(
        `Payroll record already exists for this employee in ${dto.month}`,
      );
    }

    const totals = computeTotals(dto);
    const status = dto.status === 'Draft' ? 'Draft' : 'Pending Approval';

    return (this.prisma as any).payrollRecord.create({
      data: {
        companyId,
        employeeId: dto.employeeId,
        month: dto.month,
        ...totals,
        workingDays: Number(dto.workingDays ?? 26),
        paidDays: Number(dto.paidDays ?? 26),
        lopDays: Number(dto.lopDays ?? 0),
        reason: dto.reason || null,
        status,
      },
    });
  }

  async updateRecord(companyId: string, id: string, dto: UpdatePayrollDto) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Payroll record not found');
    }
    if (existing.status === 'Disbursed') {
      throw new BadRequestException('Disbursed payroll records cannot be edited');
    }

    const totals = computeTotals(dto);
    return (this.prisma as any).payrollRecord.update({
      where: { id },
      data: {
        ...totals,
        workingDays: Number(dto.workingDays ?? existing.workingDays),
        paidDays: Number(dto.paidDays ?? existing.paidDays),
        lopDays: Number(dto.lopDays ?? existing.lopDays),
        reason: dto.reason !== undefined ? dto.reason : existing.reason,
        ...(dto.status ? { status: dto.status } : {}),
      },
    });
  }

  async runMonthlyPayroll(companyId: string, month: string) {
    const employees = await this.prisma.employee.findMany({
      where: { companyId, isActive: true },
      select: { id: true, employeeCode: true, firstName: true, lastName: true, basicSalary: true },
    });

    const skippedEmployees = employees
      .filter((e) => !e.basicSalary || Number(e.basicSalary) <= 0)
      .map((e) => `${e.firstName || ''} ${e.lastName || ''}`.trim() || e.employeeCode);

    const eligible = employees.filter((e) => e.basicSalary && Number(e.basicSalary) > 0);

    const existing = await (this.prisma as any).payrollRecord.findMany({
      where: { companyId, month },
      select: { employeeId: true },
    });
    const existingSet = new Set(existing.map((e: any) => e.employeeId));

    const toCreate = eligible.filter((e) => !existingSet.has(e.id));
    if (toCreate.length === 0) {
      return { createdCount: 0, skippedEmployees };
    }

    const pfCeiling = month >= '2026-10' ? 25000 : 15000;
    await (this.prisma as any).payrollRecord.createMany({
      data: toCreate.map((emp) => {
        const basic = Number(emp.basicSalary || 0);
        const hra = Math.round(basic * 0.4);
        const allowances = Math.round(basic * 0.2);
        const gross = basic + hra + allowances;
        const pf = Math.round(Math.min(basic, pfCeiling) * 0.12);
        const esi = gross <= 21000 ? Math.round(gross * 0.0075) : 0;
        const totalDed = pf + esi;
        const net = Math.max(0, gross - totalDed);
        return {
          companyId,
          employeeId: emp.id,
          month,
          basicSalary: basic,
          hra,
          allowances,
          overtimePay: 0,
          bonus: 0,
          grossSalary: gross,
          pfDeduction: pf,
          esiDeduction: esi,
          tdsDeduction: 0,
          lopDeduction: 0,
          otherDeductions: 0,
          totalDeductions: totalDed,
          netPayable: net,
          workingDays: 26,
          paidDays: 26,
          lopDays: 0,
          status: 'Pending Approval',
        };
      }),
    });

    return { createdCount: toCreate.length, skippedEmployees };
  }

  async approveRecord(companyId: string, userId: string, id: string) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Payroll record not found');
    if (!['Draft', 'Pending Approval'].includes(existing.status)) {
      throw new BadRequestException(`Cannot approve record in ${existing.status} status`);
    }
    return (this.prisma as any).payrollRecord.update({
      where: { id },
      data: {
        status: 'Processed',
        approvedBy: userId,
        approvedAt: new Date(),
      },
    });
  }

  async disburseRecord(companyId: string, id: string) {
    const existing = await (this.prisma as any).payrollRecord.findFirst({
      where: { id, companyId },
    });
    if (!existing) throw new NotFoundException('Payroll record not found');
    if (existing.status !== 'Processed') {
      throw new BadRequestException('Only Processed payroll records can be disbursed');
    }
    return (this.prisma as any).payrollRecord.update({
      where: { id },
      data: {
        status: 'Disbursed',
        disbursedAt: new Date(),
      },
    });
  }
}
