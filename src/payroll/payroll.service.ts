import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePayrollDto, UpdatePayrollDto } from './dto/payroll.dto';

export const DEFAULT_PAYROLL_SETTINGS = {
  pfRate: 0.12,
  pfCeiling: 25000,
  esiEmployeeRate: 0.0075,
  esiEmployerRate: 0.0325,
  esiCeiling: 21000,
};

export function computeTotals(
  dto: Partial<CreatePayrollDto>,
  settings = DEFAULT_PAYROLL_SETTINGS,
) {
  const basicSalary = Number(dto.basicSalary || 0);
  const da = Number(dto.da || 0);
  const hra = Number(dto.hra || 0);
  const allowances = Number(dto.allowances || 0);
  const otherAllowances = Number(dto.otherAllowances || 0);
  const overtimePay = Number(dto.overtimePay || 0);
  const otHours = Number(dto.otHours || 0);
  const bonus = Number(dto.bonus || 0);
  const arrears = Number(dto.arrears || 0);

  const fixedMonthlyEarnings = basicSalary + da + hra + allowances + otherAllowances;
  const grossSalary = fixedMonthlyEarnings + overtimePay + bonus + arrears;

  const workingDays = Number(dto.workingDays ?? 26);
  const lopDays = Number(dto.lopDays ?? 0);
  const paidDays = Math.max(0, workingDays - lopDays);

  // 50% Labour Code wages rule
  const wageBase = Math.max(basicSalary + da, grossSalary * 0.5);
  const pfDeduction =
    dto.pfDeduction !== undefined
      ? Number(dto.pfDeduction)
      : Math.round(Math.min(wageBase, settings.pfCeiling) * settings.pfRate);
  const esiDeduction =
    dto.esiDeduction !== undefined
      ? Number(dto.esiDeduction)
      : grossSalary <= settings.esiCeiling
        ? Math.round(grossSalary * settings.esiEmployeeRate)
        : 0;
  const employerPf =
    dto.employerPf !== undefined
      ? Number(dto.employerPf)
      : Math.round(Math.min(wageBase, settings.pfCeiling) * settings.pfRate);
  const employerEsi =
    dto.employerEsi !== undefined
      ? Number(dto.employerEsi)
      : grossSalary <= settings.esiCeiling
        ? Math.round(grossSalary * settings.esiEmployerRate)
        : 0;

  const lopDeduction =
    dto.lopDeduction !== undefined
      ? Number(dto.lopDeduction)
      : workingDays > 0 && lopDays > 0
        ? Math.round((fixedMonthlyEarnings * lopDays) / workingDays)
        : 0;

  const professionalTax = Number(dto.professionalTax || 0);
  const labourWelfareFund = Number(dto.labourWelfareFund || 0);
  const tdsDeduction = Number(dto.tdsDeduction || 0);
  const otherDeductions = Number(dto.otherDeductions || 0);
  const totalDeductions =
    pfDeduction +
    esiDeduction +
    professionalTax +
    labourWelfareFund +
    tdsDeduction +
    lopDeduction +
    otherDeductions;

  const netPayable = grossSalary - totalDeductions;
  if (netPayable < 0) {
    throw new BadRequestException('Net pay cannot be negative');
  }

  return {
    basicSalary,
    da,
    hra,
    allowances,
    otherAllowances,
    overtimePay,
    otHours,
    bonus,
    arrears,
    grossSalary,
    pfDeduction,
    esiDeduction,
    professionalTax,
    labourWelfareFund,
    tdsDeduction,
    lopDeduction,
    otherDeductions,
    totalDeductions,
    employerPf,
    employerEsi,
    netPayable,
    workingDays,
    paidDays,
    lopDays,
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

    const activeEmployees = await this.prisma.employee.findMany({
      where: { companyId, isActive: true },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        designation: { select: { name: true } },
        employmentType: true,
        joiningDate: true,
        basicSalary: true,
        hra: true,
        annualCtc: true,
        bankDetails: {
          select: {
            accountHolderName: true,
            bankName: true,
            accountNumberEncrypted: true,
            ifscCode: true,
            paymentMode: true,
          },
        },
        department: { select: { name: true } },
      },
    });

    const empIds = Array.from(
      new Set([...records.map((r: any) => r.employeeId), ...activeEmployees.map((e) => e.id)]),
    ) as string[];
    const missingEmpIds = empIds.filter((id) => !activeEmployees.some((e) => e.id === id));
    const inactiveWithRecords = missingEmpIds.length > 0
      ? await this.prisma.employee.findMany({
          where: { id: { in: missingEmpIds } },
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            designation: { select: { name: true } },
            employmentType: true,
            joiningDate: true,
            basicSalary: true,
            hra: true,
            annualCtc: true,
            bankDetails: {
              select: {
                accountHolderName: true,
                bankName: true,
                accountNumberEncrypted: true,
                ifscCode: true,
                paymentMode: true,
              },
            },
            department: { select: { name: true } },
          },
        })
      : [];
    const employees = [...activeEmployees, ...inactiveWithRecords];
    const empMap = new Map(employees.map((e) => [e.id, e]));

    const parseMonthBounds = (m: string): { start: Date; end: Date } | null => {
      const parsed = new Date(`${m} 1`);
      if (Number.isNaN(parsed.getTime())) return null;
      const y = parsed.getFullYear();
      const mo = parsed.getMonth();
      return {
        start: new Date(Date.UTC(y, mo, 1, 0, 0, 0, 0)),
        end: new Date(Date.UTC(y, mo + 1, 0, 23, 59, 59, 999)),
      };
    };

    const monthBoundsMap = new Map<string, { start: Date; end: Date }>();
    for (const r of records as any[]) {
      if (r.month && !monthBoundsMap.has(r.month)) {
        const b = parseMonthBounds(r.month);
        if (b) monthBoundsMap.set(r.month, b);
      }
    }

    const allBounds = Array.from(monthBoundsMap.values());
    const minStart = allBounds.length ? new Date(Math.min(...allBounds.map((b) => b.start.getTime()))) : null;
    const maxEnd = allBounds.length ? new Date(Math.max(...allBounds.map((b) => b.end.getTime()))) : null;

    const [attendances, approvedLeaves] =
      empIds.length > 0 && minStart && maxEnd
        ? await Promise.all([
            this.prisma.attendance.findMany({
              where: {
                companyId,
                employeeId: { in: empIds },
                date: { gte: minStart, lte: maxEnd },
              },
              select: { employeeId: true, date: true, status: true },
            }),
            this.prisma.leaveRequest.findMany({
              where: {
                companyId,
                employeeId: { in: empIds },
                status: 'APPROVED',
                startDate: { lte: maxEnd },
                endDate: { gte: minStart },
              },
              select: { employeeId: true, startDate: true, endDate: true, durationType: true, days: true },
            }),
          ])
        : [[], []];

    const mappedRecords = records.map((r: any) => {
      const emp = empMap.get(r.employeeId);
      const name = emp
        ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode
        : 'Employee';
      const bounds = r.month ? monthBoundsMap.get(r.month) : undefined;
      let presentDays = 0;
      let absentDays = 0;
      let halfDays = 0;
      let leaveDays = 0;

      if (bounds) {
        for (const a of attendances) {
          if (a.employeeId !== r.employeeId) continue;
          const t = new Date(a.date).getTime();
          if (t < bounds.start.getTime() || t > bounds.end.getTime()) continue;
          const st = String(a.status || '').toUpperCase();
          if (st === 'PRESENT') presentDays += 1;
          else if (st === 'ABSENT') absentDays += 1;
          else if (st === 'HALF_DAY') halfDays += 1;
        }
        for (const lv of approvedLeaves) {
          if (lv.employeeId !== r.employeeId) continue;
          const s = Math.max(new Date(lv.startDate).getTime(), bounds.start.getTime());
          const e = Math.min(new Date(lv.endDate).getTime(), bounds.end.getTime());
          if (e < s) continue;
          if (String(lv.durationType || '').toLowerCase().includes('half') || lv.days === 0.5) {
            leaveDays += 0.5;
          } else {
            const sDay = Date.UTC(new Date(s).getUTCFullYear(), new Date(s).getUTCMonth(), new Date(s).getUTCDate());
            const eDay = Date.UTC(new Date(e).getUTCFullYear(), new Date(e).getUTCMonth(), new Date(e).getUTCDate());
            leaveDays += Math.floor((eDay - sDay) / 86400000) + 1;
          }
        }
      }

      const rawAcct = emp?.bankDetails?.accountNumberEncrypted || '';
      const maskedAccountNumber = rawAcct ? `****${String(rawAcct).slice(-4)}` : null;

      return {
        ...r,
        empId: emp?.employeeCode || r.employeeId,
        name,
        designation: emp?.designation?.name || null,
        employmentType: emp?.employmentType || null,
        joiningDate: emp?.joiningDate || null,
        department: emp?.department?.name || '--',
        accountHolderName: emp?.bankDetails?.accountHolderName || null,
        bankName: emp?.bankDetails?.bankName || null,
        maskedAccountNumber,
        ifscCode: emp?.bankDetails?.ifscCode || null,
        paymentMode: emp?.bankDetails?.paymentMode || null,
        masterBasicSalary: emp?.basicSalary !== null && emp?.basicSalary !== undefined ? Number(emp.basicSalary) : null,
        masterHra: emp?.hra !== null && emp?.hra !== undefined ? Number(emp.hra) : null,
        annualCtc: emp?.annualCtc !== null && emp?.annualCtc !== undefined ? Number(emp.annualCtc) : null,
        presentDays,
        absentDays,
        halfDays,
        leaveDays,
      };
    });

    const recordEmpIds = new Set(records.map((r: any) => r.employeeId));
    const activeBounds = month && month !== 'all' ? parseMonthBounds(month) : null;
    const missingActive = activeEmployees
      .filter((emp) => !recordEmpIds.has(emp.id))
      .map((emp) => {
        const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode;
        const rawAcct = emp.bankDetails?.accountNumberEncrypted || '';
        const maskedAccountNumber = rawAcct ? `****${String(rawAcct).slice(-4)}` : null;
        let presentDays: number | null = null;
        let absentDays: number | null = null;
        let halfDays: number | null = null;
        let leaveDays: number | null = null;

        if (activeBounds) {
          presentDays = 0;
          absentDays = 0;
          halfDays = 0;
          leaveDays = 0;
          for (const a of attendances) {
            if (a.employeeId !== emp.id) continue;
            const t = new Date(a.date).getTime();
            if (t < activeBounds.start.getTime() || t > activeBounds.end.getTime()) continue;
            const st = String(a.status || '').toUpperCase();
            if (st === 'PRESENT') presentDays += 1;
            else if (st === 'ABSENT') absentDays += 1;
            else if (st === 'HALF_DAY') halfDays += 1;
          }
          for (const lv of approvedLeaves) {
            if (lv.employeeId !== emp.id) continue;
            const s = Math.max(new Date(lv.startDate).getTime(), activeBounds.start.getTime());
            const e = Math.min(new Date(lv.endDate).getTime(), activeBounds.end.getTime());
            if (e < s) continue;
            if (String(lv.durationType || '').toLowerCase().includes('half') || lv.days === 0.5) {
              leaveDays += 0.5;
            } else {
              const sDay = Date.UTC(new Date(s).getUTCFullYear(), new Date(s).getUTCMonth(), new Date(s).getUTCDate());
              const eDay = Date.UTC(new Date(e).getUTCFullYear(), new Date(e).getUTCMonth(), new Date(e).getUTCDate());
              leaveDays += Math.floor((eDay - sDay) / 86400000) + 1;
            }
          }
        }

        return {
          id: `unprocessed-${emp.id}`,
          employeeId: emp.id,
          empId: emp.employeeCode,
          name,
          designation: emp.designation?.name || null,
          employmentType: emp.employmentType || null,
          joiningDate: emp.joiningDate || null,
          department: emp.department?.name || '--',
          accountHolderName: emp.bankDetails?.accountHolderName || null,
          bankName: emp.bankDetails?.bankName || null,
          maskedAccountNumber,
          ifscCode: emp.bankDetails?.ifscCode || null,
          paymentMode: emp.bankDetails?.paymentMode || null,
          masterBasicSalary: emp.basicSalary !== null && emp.basicSalary !== undefined ? Number(emp.basicSalary) : null,
          masterHra: emp.hra !== null && emp.hra !== undefined ? Number(emp.hra) : null,
          annualCtc: emp.annualCtc !== null && emp.annualCtc !== undefined ? Number(emp.annualCtc) : null,
          month: month && month !== 'all' ? month : null,
          status: 'Not Processed',
          presentDays,
          absentDays,
          halfDays,
          leaveDays,
        };
      });

    return [...mappedRecords, ...missingActive];
  }

  async createManual(companyId: string, dto: CreatePayrollDto, enteredBy?: string) {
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

    const merged = {
      ...existing,
      ...dto,
    };
    const totals = computeTotals(merged);
    const status = dto.status === 'Draft' ? 'Draft' : 'Pending Approval';

    return (this.prisma as any).payrollRecord.create({
      data: {
        companyId,
        employeeId: dto.employeeId,
        month: dto.month,
        ...totals,
        reason: dto.reason,
        enteredBy: enteredBy || null,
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

    const merged = {
      ...existing,
      ...dto,
    };
    const totals = computeTotals(merged);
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
