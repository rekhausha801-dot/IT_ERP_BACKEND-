import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreatePayslipDto,
  GeneratePayslipsDto,
  QueryPayslipsDto,
  UpdatePayslipDto,
} from './dto/payslip.dto';
import {
  calculatePayslipBreakdown,
  DEFAULT_PAYSLIP_TAX_CONFIG,
  getEsiContributionPeriodMonths,
  type PayslipTaxConfig,
} from './payslip-calculator';

const ELEVATED_ROLES = new Set([
  'SUPER_ADMIN',
  'ADMIN',
  'HR_MANAGER',
  'FINANCE',
]);

function normalizeRole(role?: string | null): string {
  return String(role || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
}

function formatMonthLabel(year: number, month: number): string {
  const dt = new Date(Date.UTC(year, Math.max(0, month - 1), 1));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}

@Injectable()
export class PayslipsService {
  constructor(private readonly prisma: PrismaService) {}

  private async getTaxConfig(companyId: string): Promise<PayslipTaxConfig> {
    const settings = await this.prisma.taxSettings.findUnique({
      where: { companyId },
    });
    if (!settings) {
      return DEFAULT_PAYSLIP_TAX_CONFIG;
    }
    return {
      pfRate: Number(settings.pfRate ?? DEFAULT_PAYSLIP_TAX_CONFIG.pfRate),
      pfWageCeiling: Number(
        settings.pfWageCeiling ?? DEFAULT_PAYSLIP_TAX_CONFIG.pfWageCeiling,
      ),
      pfWageCeilingLegacy: Number(
        settings.pfWageCeilingLegacy ??
          DEFAULT_PAYSLIP_TAX_CONFIG.pfWageCeilingLegacy,
      ),
      pfCeilingEffectiveDate: settings.pfCeilingEffectiveDate
        ? settings.pfCeilingEffectiveDate.toISOString().slice(0, 10)
        : DEFAULT_PAYSLIP_TAX_CONFIG.pfCeilingEffectiveDate,
      esiRate: Number(settings.esiRate ?? DEFAULT_PAYSLIP_TAX_CONFIG.esiRate),
      esiThreshold: Number(
        settings.esiThreshold ?? DEFAULT_PAYSLIP_TAX_CONFIG.esiThreshold,
      ),
    };
  }

  private async isCoveredInEsiPeriod(
    companyId: string,
    employeeId: string,
    year: number,
    month: number,
  ): Promise<boolean> {
    const periodMonths = getEsiContributionPeriodMonths(year, month).filter(
      (pm) => pm.year < year || (pm.year === year && pm.month < month),
    );
    if (periodMonths.length === 0) return false;
    const existing = await this.prisma.payslip.findFirst({
      where: {
        companyId,
        employeeId,
        esiDeduction: { gt: 0 },
        OR: periodMonths.map((pm) => ({ year: pm.year, month: pm.month })),
      },
      select: { id: true },
    });
    return Boolean(existing);
  }

  private mapPayslip(row: any) {
    const basicSalary = Number(row.basicSalary ?? 0);
    const hra = Number(row.hra ?? 0);
    const manualAllowance = Number(row.manualAllowance ?? 0);
    const allowances = Number(row.allowances ?? 0);
    const grossSalary = Number((basicSalary + allowances).toFixed(2));
    const pfDeduction = Number(row.pfDeduction ?? 0);
    const esiDeduction = Number(row.esiDeduction ?? 0);
    const ptDeduction = Number(row.ptDeduction ?? 0);
    const tdsDeduction = Number(row.tdsDeduction ?? 0);
    const otherDeductions = Number(row.otherDeductions ?? 0);
    const deductions = Number(row.deductions ?? 0);
    const netSalary = Number(row.netSalary ?? 0);

    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeCode: row.employee?.employeeCode ?? '—',
      employeeName: row.employee
        ? `${row.employee.firstName} ${row.employee.lastName}`.trim()
        : '—',
      department: row.employee?.department?.name ?? '—',
      designation: row.employee?.designation?.name ?? '—',
      branch: row.employee?.branch?.name ?? '—',
      paymentMode: row.employee?.paymentMode ?? 'Bank Transfer',
      month: row.month,
      year: row.year,
      monthLabel: formatMonthLabel(row.year, row.month),
      basicSalary,
      hra,
      manualAllowance,
      allowances,
      grossSalary,
      pfDeduction,
      esiDeduction,
      ptDeduction,
      tdsDeduction,
      otherDeductions,
      deductions,
      netSalary,
      status: row.status,
      remarks: row.remarks ?? '',
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async findAll(user: AuthenticatedUser, query: QueryPayslipsDto) {
    const role = normalizeRole(user.roleName);
    const isElevated = ELEVATED_ROLES.has(role);

    const where: Prisma.PayslipWhereInput = {
      companyId: user.companyId,
      ...(query.month ? { month: query.month } : {}),
      ...(query.year ? { year: query.year } : {}),
      ...(query.status && query.status !== 'ALL' ? { status: query.status } : {}),
      ...(isElevated
        ? query.employeeId
          ? { employeeId: query.employeeId }
          : {}
        : { employee: { userId: user.id } }),
    };

    const rows = await this.prisma.payslip.findMany({
      where,
      include: {
        employee: {
          select: {
            employeeCode: true,
            firstName: true,
            lastName: true,
            paymentMode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            branch: { select: { name: true } },
          },
        },
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }, { createdAt: 'desc' }],
    });

    let items = rows.map((r) => this.mapPayslip(r));
    const search = query.search?.trim().toLowerCase();
    if (search) {
      items = items.filter((item) =>
        [
          item.employeeCode,
          item.employeeName,
          item.department,
          item.designation,
          item.monthLabel,
        ]
          .join(' ')
          .toLowerCase()
          .includes(search),
      );
    }

    const summary = items.reduce(
      (acc, item) => {
        acc.totalCount += 1;
        acc.totalGross += item.grossSalary;
        acc.totalDeductions += item.deductions;
        acc.totalNet += item.netSalary;
        if (item.status === 'Paid') acc.paidCount += 1;
        else acc.pendingCount += 1;
        return acc;
      },
      {
        totalCount: 0,
        paidCount: 0,
        pendingCount: 0,
        totalGross: 0,
        totalDeductions: 0,
        totalNet: 0,
      },
    );

    return {
      items,
      summary: {
        ...summary,
        totalGross: Number(summary.totalGross.toFixed(2)),
        totalDeductions: Number(summary.totalDeductions.toFixed(2)),
        totalNet: Number(summary.totalNet.toFixed(2)),
      },
    };
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const role = normalizeRole(user.roleName);
    const isElevated = ELEVATED_ROLES.has(role);

    const row = await this.prisma.payslip.findFirst({
      where: {
        id,
        companyId: user.companyId,
      },
      include: {
        employee: {
          select: {
            userId: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            paymentMode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            branch: { select: { name: true } },
          },
        },
      },
    });
    if (!row) {
      throw new NotFoundException('Payslip not found');
    }
    if (!isElevated && row.employee?.userId !== user.id) {
      throw new ForbiddenException('You can only view your own payslips');
    }
    return this.mapPayslip(row);
  }

  async create(user: AuthenticatedUser, dto: CreatePayslipDto) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: dto.employeeId,
        companyId: user.companyId,
        isActive: true,
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        basicSalary: true,
        hra: true,
      },
    });
    if (!employee) {
      throw new NotFoundException('Active employee not found in this company');
    }

    const basicSalary = Number(employee.basicSalary ?? 0);
    if (!employee.basicSalary || basicSalary <= 0) {
      throw new BadRequestException(
        `Employee ${employee.employeeCode} (${employee.firstName}) has no basicSalary configured`,
      );
    }

    const existing = await this.prisma.payslip.findUnique({
      where: {
        employeeId_month_year: {
          employeeId: employee.id,
          month: dto.month,
          year: dto.year,
        },
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(
        `Payslip already exists for ${employee.employeeCode} for ${formatMonthLabel(dto.year, dto.month)}`,
      );
    }

    const config = await this.getTaxConfig(user.companyId);
    const coveredInContributionPeriod = await this.isCoveredInEsiPeriod(
      user.companyId,
      employee.id,
      dto.year,
      dto.month,
    );

    const calc = calculatePayslipBreakdown({
      month: dto.month,
      year: dto.year,
      basicSalary,
      hra: Number(employee.hra ?? 0),
      manualAllowance: dto.manualAllowance ?? 0,
      ptDeduction: dto.ptDeduction ?? 0,
      tdsDeduction: dto.tdsDeduction ?? 0,
      otherDeductions: dto.otherDeductions ?? 0,
      coveredInContributionPeriod,
      config,
    });

    const created = await this.prisma.payslip.create({
      data: {
        companyId: user.companyId,
        employeeId: employee.id,
        month: dto.month,
        year: dto.year,
        basicSalary: calc.basicSalary,
        hra: calc.hra,
        manualAllowance: calc.manualAllowance,
        allowances: calc.allowances,
        pfDeduction: calc.pfDeduction,
        esiDeduction: calc.esiDeduction,
        ptDeduction: calc.ptDeduction,
        tdsDeduction: calc.tdsDeduction,
        otherDeductions: calc.otherDeductions,
        deductions: calc.deductions,
        netSalary: calc.netSalary,
        status: 'Generated',
        remarks: dto.remarks?.trim() || null,
      },
      include: {
        employee: {
          select: {
            employeeCode: true,
            firstName: true,
            lastName: true,
            paymentMode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            branch: { select: { name: true } },
          },
        },
      },
    });

    return this.mapPayslip(created);
  }

  async generateForMonth(user: AuthenticatedUser, dto: GeneratePayslipsDto) {
    const employees = await this.prisma.employee.findMany({
      where: {
        companyId: user.companyId,
        isActive: true,
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        basicSalary: true,
        hra: true,
      },
      orderBy: { employeeCode: 'asc' },
    });

    const existingSlips = await this.prisma.payslip.findMany({
      where: {
        companyId: user.companyId,
        month: dto.month,
        year: dto.year,
      },
      select: { employeeId: true },
    });
    const existingEmpIds = new Set(existingSlips.map((s) => s.employeeId));

    const config = await this.getTaxConfig(user.companyId);
    const created: any[] = [];
    const skippedNoSalary: Array<{
      employeeId: string;
      employeeCode: string;
      name: string;
    }> = [];
    const skippedDuplicate: Array<{
      employeeId: string;
      employeeCode: string;
      name: string;
    }> = [];

    for (const emp of employees) {
      const empName = `${emp.firstName} ${emp.lastName}`.trim();
      const basicSalary = Number(emp.basicSalary ?? 0);
      if (!emp.basicSalary || basicSalary <= 0) {
        skippedNoSalary.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          name: empName,
        });
        continue;
      }
      if (existingEmpIds.has(emp.id)) {
        skippedDuplicate.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          name: empName,
        });
        continue;
      }

      const coveredInContributionPeriod = await this.isCoveredInEsiPeriod(
        user.companyId,
        emp.id,
        dto.year,
        dto.month,
      );

      const calc = calculatePayslipBreakdown({
        month: dto.month,
        year: dto.year,
        basicSalary,
        hra: Number(emp.hra ?? 0),
        coveredInContributionPeriod,
        config,
      });

      const row = await this.prisma.payslip.create({
        data: {
          companyId: user.companyId,
          employeeId: emp.id,
          month: dto.month,
          year: dto.year,
          basicSalary: calc.basicSalary,
          hra: calc.hra,
          manualAllowance: calc.manualAllowance,
          allowances: calc.allowances,
          pfDeduction: calc.pfDeduction,
          esiDeduction: calc.esiDeduction,
          ptDeduction: calc.ptDeduction,
          tdsDeduction: calc.tdsDeduction,
          otherDeductions: calc.otherDeductions,
          deductions: calc.deductions,
          netSalary: calc.netSalary,
          status: 'Generated',
        },
        include: {
          employee: {
            select: {
              employeeCode: true,
              firstName: true,
              lastName: true,
              paymentMode: true,
              department: { select: { name: true } },
              designation: { select: { name: true } },
              branch: { select: { name: true } },
            },
          },
        },
      });
      created.push(this.mapPayslip(row));
    }

    return {
      createdCount: created.length,
      created,
      skippedNoSalary,
      skippedDuplicate,
    };
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdatePayslipDto) {
    const existing = await this.prisma.payslip.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!existing) {
      throw new NotFoundException('Payslip not found');
    }

    const config = await this.getTaxConfig(user.companyId);
    const coveredInContributionPeriod = await this.isCoveredInEsiPeriod(
      user.companyId,
      existing.employeeId,
      existing.year,
      existing.month,
    );

    const calc = calculatePayslipBreakdown({
      month: existing.month,
      year: existing.year,
      basicSalary: Number(existing.basicSalary),
      hra: Number(existing.hra),
      manualAllowance:
        dto.manualAllowance ?? Number(existing.manualAllowance ?? 0),
      ptDeduction: dto.ptDeduction ?? Number(existing.ptDeduction ?? 0),
      tdsDeduction: dto.tdsDeduction ?? Number(existing.tdsDeduction ?? 0),
      otherDeductions:
        dto.otherDeductions ?? Number(existing.otherDeductions ?? 0),
      coveredInContributionPeriod,
      config,
    });

    const nextStatus = dto.status ?? existing.status;
    const paidAt =
      nextStatus === 'Paid'
        ? existing.paidAt ?? new Date()
        : dto.status !== undefined
          ? null
          : existing.paidAt;

    const updated = await this.prisma.payslip.update({
      where: { id },
      data: {
        manualAllowance: calc.manualAllowance,
        allowances: calc.allowances,
        pfDeduction: calc.pfDeduction,
        esiDeduction: calc.esiDeduction,
        ptDeduction: calc.ptDeduction,
        tdsDeduction: calc.tdsDeduction,
        otherDeductions: calc.otherDeductions,
        deductions: calc.deductions,
        netSalary: calc.netSalary,
        status: nextStatus,
        paidAt,
        ...(dto.remarks !== undefined
          ? { remarks: dto.remarks.trim() || null }
          : {}),
      },
      include: {
        employee: {
          select: {
            employeeCode: true,
            firstName: true,
            lastName: true,
            paymentMode: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            branch: { select: { name: true } },
          },
        },
      },
    });

    return this.mapPayslip(updated);
  }
}
