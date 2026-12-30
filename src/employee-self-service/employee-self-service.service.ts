import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { ApplyLeaveDto, AssignEmployeeQuotasDto, AssignLeaveQuotaDto, CreateHolidayDto, PublishHolidaysDto, UpdateHolidayDto } from './dto/employee-self-service.dto';

export interface LeavePolicyDef {
  type: string;
  shortCode: string;
  annualQuota: number;
  isPaid: boolean;
}

export const LEAVE_POLICIES: LeavePolicyDef[] = [
  { type: 'Casual Leave (CL)', shortCode: 'CL', annualQuota: 12, isPaid: true },
  { type: 'Sick Leave (SL)', shortCode: 'SL', annualQuota: 10, isPaid: true },
  { type: 'Earned Leave (EL)', shortCode: 'EL', annualQuota: 15, isPaid: true },
  { type: 'Maternity / Paternity', shortCode: 'ML/PL', annualQuota: 90, isPaid: true },
  { type: 'Loss of Pay (LOP)', shortCode: 'LOP', annualQuota: 0, isPaid: false },
];

const COMPANY_HOLIDAYS = new Set<string>([
  '2026-01-01',
  '2026-01-14',
  '2026-01-26',
  '2026-05-01',
  '2026-08-15',
  '2026-10-02',
  '2026-11-08',
  '2026-12-25',
]);

function formatDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function expandHolidayDates(holidays: Array<{ date: Date; endDate?: Date | null }>): Set<string> {
  const set = new Set<string>();
  for (const h of holidays) {
    const start = new Date(`${formatDateOnly(h.date)}T00:00:00.000Z`);
    const end = new Date(`${formatDateOnly(h.endDate || h.date)}T00:00:00.000Z`);
    const cur = new Date(start);
    while (cur <= end) {
      set.add(formatDateOnly(cur));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }
  return set;
}

function calculateWorkingDaysServer(
  startStr: string,
  endStr: string,
  durationType: string,
  extraHolidays: Set<string> = new Set(),
): number {
  const start = new Date(`${startStr.slice(0, 10)}T00:00:00.000Z`);
  const end = new Date(`${endStr.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 0;
  }
  if (end < start) {
    return 0;
  }

  if (durationType === 'First Half' || durationType === 'Second Half') {
    if (formatDateOnly(start) !== formatDateOnly(end)) {
      throw new BadRequestException(
        'Half-day leave must have the same From Date and To Date',
      );
    }
    const day = start.getUTCDay();
    const iso = formatDateOnly(start);
    if (day === 0 || day === 6 || COMPANY_HOLIDAYS.has(iso) || extraHolidays.has(iso)) {
      return 0;
    }
    return 0.5;
  }

  let count = 0;
  const cur = new Date(start);
  while (cur <= end) {
    const day = cur.getUTCDay();
    const iso = formatDateOnly(cur);
    if (day !== 0 && day !== 6 && !COMPANY_HOLIDAYS.has(iso) && !extraHolidays.has(iso)) {
      count += 1;
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return count;
}

function omitDocumentPath<T extends { documentPath?: string | null }>(row: T): Omit<T, 'documentPath'> {
  const { documentPath: _removed, ...rest } = row;
  return rest;
}

@Injectable()
export class EmployeeSelfServiceService {
  constructor(private readonly prisma: PrismaService) {}

  async getLeaves(employeeId: string | null | undefined) {
    if (!employeeId) {
      return [];
    }
    const rows = await this.prisma.leaveRequest.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'desc' },
    });
    const approverIds = Array.from(
      new Set(rows.map((r) => r.approvedBy).filter((id): id is string => Boolean(id))),
    );
    const approvers = approverIds.length > 0
      ? await this.prisma.user.findMany({
          where: { id: { in: approverIds } },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
      : [];
    const approverMap = new Map(
      approvers.map((u) => [
        u.id,
        `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email,
      ]),
    );
    return rows.map((r) => ({
      ...omitDocumentPath(r),
      approvedByName: r.approvedBy ? approverMap.get(r.approvedBy) || '--' : '--',
    }));
  }

  async getLeaveBalances(
    employeeId: string | null | undefined,
    year = new Date().getUTCFullYear(),
  ) {
    if (!employeeId) {
      return LEAVE_POLICIES.map((p) => ({
        ...p,
        used: 0,
        pending: 0,
        remaining: p.isPaid ? p.annualQuota : 0,
      }));
    }

    const yearStart = new Date(`${year}-01-01T00:00:00.000Z`);
    const yearEnd = new Date(`${year}-12-31T23:59:59.999Z`);
    const [leaves, quotas] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId,
          startDate: { gte: yearStart, lte: yearEnd },
          status: { in: ['APPROVED', 'PENDING'] },
        },
        select: { leaveType: true, days: true, status: true },
      }),
      this.prisma.leaveQuota.findMany({
        where: { employeeId, year },
      }),
    ]);

    return LEAVE_POLICIES.map((p) => {
      const q = quotas.find((item) => item.leaveType === p.type);
      const notAssigned = p.isPaid && !q;
      const assigned = q ? Number(q.assignedDays) : 0;
      const used = leaves
        .filter((l) => l.leaveType === p.type && l.status === 'APPROVED')
        .reduce((sum, l) => sum + Number(l.days || 0), 0);
      const pending = leaves
        .filter((l) => l.leaveType === p.type && l.status === 'PENDING')
        .reduce((sum, l) => sum + Number(l.days || 0), 0);
      const remaining = p.isPaid && !notAssigned
        ? Math.max(0, assigned - used - pending)
        : 0;
      return {
        ...p,
        annualQuota: assigned,
        notAssigned,
        used,
        pending,
        remaining,
      };
    });
  }

  async applyLeave(
    companyId: string,
    employeeId: string | null | undefined,
    dto: ApplyLeaveDto,
    file?: { originalname: string; filename: string; path: string },
  ) {
    if (!employeeId) {
      throw new BadRequestException('Employee profile not linked to user');
    }

    const durationType = dto.durationType || 'Full Day';
    const publishedHolidays = await (this.prisma as any).companyHoliday.findMany({
      where: { companyId, status: 'PUBLISHED' },
      select: { date: true, endDate: true },
    });
    const extraHolidays = expandHolidayDates(publishedHolidays);
    const workingDays = calculateWorkingDaysServer(
      dto.startDate,
      dto.endDate,
      durationType,
      extraHolidays,
    );
    if (workingDays <= 0) {
      throw new BadRequestException(
        'Selected dates contain no working days (or To Date is before From Date)',
      );
    }

    const startDate = new Date(`${dto.startDate.slice(0, 10)}T00:00:00.000Z`);
    const endDate = new Date(`${dto.endDate.slice(0, 10)}T00:00:00.000Z`);

    // Check overlapping PENDING or APPROVED leave requests
    const overlapping = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
    });
    if (overlapping) {
      throw new BadRequestException(
        'You already have a pending or approved leave request overlapping these dates',
      );
    }

    // Check balance for paid leave types
    const balances = await this.getLeaveBalances(employeeId);
    const bal = balances.find((b) => b.type === dto.leaveType);
    if (bal && bal.isPaid) {
      if ((bal as any).notAssigned) {
        throw new BadRequestException(
          `Leave quota for ${dto.leaveType} has not been assigned by HR yet.`,
        );
      }
      if (workingDays > bal.remaining) {
        throw new BadRequestException(
          `Insufficient ${dto.leaveType} balance. Remaining: ${bal.remaining} day(s).`,
        );
      }
    }

    const created = await this.prisma.leaveRequest.create({
      data: {
        companyId,
        employeeId,
        leaveType: dto.leaveType,
        durationType,
        startDate,
        endDate,
        days: workingDays,
        reason: dto.reason,
        documentName: file?.originalname || dto.documentRef || null,
        documentPath: file?.path || null,
        emergencyContact: dto.emergencyContact || null,
        status: 'PENDING',
      },
    });

    // Notify HR / Admin users of the same company (excluding requester)
    try {
      const emp = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { firstName: true, lastName: true, userId: true },
      });
      const empName = emp
        ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'An employee'
        : 'An employee';

      const hrUsers = await this.prisma.user.findMany({
        where: {
          companyId,
          isActive: true,
          role: {
            name: {
              in: [
                'SUPER_ADMIN',
                'Super Admin',
                'ADMIN',
                'Admin',
                'COMPANY_ADMIN',
                'HR_MANAGER',
                'HR Manager',
                'HR',
              ],
            },
          },
          ...(emp?.userId ? { id: { not: emp.userId } } : {}),
        },
        select: { id: true },
      });

      if (hrUsers.length > 0) {
        const fromStr = formatDateOnly(startDate);
        const toStr = formatDateOnly(endDate);
        await this.prisma.notification.createMany({
          data: hrUsers.map((u) => ({
            companyId,
            userId: u.id,
            title: 'New Leave Request',
            message: `${empName} applied for ${dto.leaveType}, ${fromStr} to ${toStr} (${workingDays} day${workingDays === 1 ? '' : 's'})`,
            type: 'LEAVE_REQUEST',
          })),
        });
      }
    } catch {
      // Do not fail leave submission if notification fails
    }

    return omitDocumentPath(created);
  }

  async cancelLeave(employeeId: string | null | undefined, leaveId: string) {
    if (!employeeId) {
      throw new BadRequestException('Employee profile not linked to user');
    }
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, employeeId },
    });
    if (!leave) {
      throw new NotFoundException('Leave request not found');
    }
    if (!['PENDING', 'APPROVED'].includes(leave.status)) {
      throw new BadRequestException('Only pending or approved leave requests can be cancelled');
    }
    const updated = await this.prisma.leaveRequest.update({
      where: { id: leaveId },
      data: { status: 'CANCELLED' },
    });
    return omitDocumentPath(updated);
  }

  async getAllCompanyLeaves(companyId: string) {
    const rows = await this.prisma.leaveRequest.findMany({
      where: { companyId },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            department: true,
            designation: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const approverIds = Array.from(
      new Set(rows.map((r) => r.approvedBy).filter((id): id is string => Boolean(id))),
    );
    const approvers = approverIds.length > 0
      ? await this.prisma.user.findMany({
          where: { id: { in: approverIds } },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
      : [];
    const approverMap = new Map(
      approvers.map((u) => [
        u.id,
        `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email,
      ]),
    );
    return rows.map((r) => ({
      ...omitDocumentPath(r),
      approvedByName: r.approvedBy ? approverMap.get(r.approvedBy) || '--' : '--',
    }));
  }

  async getEmployeesLeaveOverview(
    companyId: string,
    year = new Date().getUTCFullYear(),
  ) {
    const yearStart = new Date(`${year}-01-01T00:00:00.000Z`);
    const yearEnd = new Date(`${year}-12-31T23:59:59.999Z`);

    const [employees, quotas, requests] = await Promise.all([
      this.prisma.employee.findMany({
        where: { companyId, isActive: true },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          email: true,
          department: true,
          designation: true,
        },
        orderBy: { employeeCode: 'asc' },
      }),
      this.prisma.leaveQuota.findMany({
        where: { companyId, year },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          companyId,
          startDate: { gte: yearStart, lte: yearEnd },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const approverIds = Array.from(
      new Set(requests.map((r) => r.approvedBy).filter((id): id is string => Boolean(id))),
    );
    const approvers = approverIds.length > 0
      ? await this.prisma.user.findMany({
          where: { id: { in: approverIds } },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
      : [];
    const approverMap = new Map(
      approvers.map((u) => [
        u.id,
        `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email,
      ]),
    );

    return employees.map((emp) => {
      const empQuotas = quotas.filter((q) => q.employeeId === emp.id);
      const empRequests = requests
        .filter((r) => r.employeeId === emp.id)
        .map((r) => ({
          ...omitDocumentPath(r),
          approvedByName: r.approvedBy ? approverMap.get(r.approvedBy) || '--' : '--',
        }));

      const balances = LEAVE_POLICIES.map((pol) => {
        const q = empQuotas.find((item) => item.leaveType === pol.type);
        const notAssigned = pol.isPaid && !q;
        const assigned = q ? Number(q.assignedDays) : 0;
        const used = empRequests
          .filter((r) => r.leaveType === pol.type && r.status === 'APPROVED')
          .reduce((s, r) => s + Number(r.days || 0), 0);
        const pending = empRequests
          .filter((r) => r.leaveType === pol.type && r.status === 'PENDING')
          .reduce((s, r) => s + Number(r.days || 0), 0);
        const remaining = pol.isPaid && !notAssigned
          ? Math.max(0, assigned - used - pending)
          : 0;
        return {
          type: pol.type,
          shortCode: pol.shortCode,
          isPaid: pol.isPaid,
          notAssigned,
          assigned,
          used,
          pending,
          remaining,
        };
      });

      return {
        ...emp,
        department: (emp.department as any)?.name || (typeof emp.department === 'string' ? emp.department : ''),
        designation: (emp.designation as any)?.name || (typeof emp.designation === 'string' ? emp.designation : ''),
        name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email || 'Employee',
        balances,
        requests: empRequests,
      };
    });
  }

  async assignLeaveQuotas(
    companyId: string,
    updatedByUserId: string,
    dto: AssignLeaveQuotaDto,
  ) {
    if (!dto.employeeIds || dto.employeeIds.length === 0) {
      throw new BadRequestException('Select at least one employee');
    }
    const yearStart = new Date(`${dto.year}-01-01T00:00:00.000Z`);
    const yearEnd = new Date(`${dto.year}-12-31T23:59:59.999Z`);

    const employees = await this.prisma.employee.findMany({
      where: { companyId, id: { in: dto.employeeIds }, isActive: true },
      select: { id: true, firstName: true, lastName: true, userId: true },
    });
    if (employees.length === 0) {
      throw new NotFoundException('No matching active employees found');
    }

    for (const emp of employees) {
      const activeRequests = await this.prisma.leaveRequest.findMany({
        where: {
          employeeId: emp.id,
          leaveType: dto.leaveType,
          status: { in: ['APPROVED', 'PENDING'] },
          startDate: { gte: yearStart, lte: yearEnd },
        },
        select: { days: true },
      });
      const committed = activeRequests.reduce((s, r) => s + Number(r.days || 0), 0);
      if (dto.assignedDays < committed) {
        const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.id;
        throw new BadRequestException(
          `Cannot set ${dto.leaveType} quota to ${dto.assignedDays} for ${name}: ${committed} day(s) already used/pending`,
        );
      }
    }

    await this.prisma.$transaction(
      employees.map((emp) =>
        this.prisma.leaveQuota.upsert({
          where: {
            employeeId_year_leaveType: {
              employeeId: emp.id,
              year: dto.year,
              leaveType: dto.leaveType,
            },
          },
          update: {
            assignedDays: dto.assignedDays,
            updatedBy: updatedByUserId,
          },
          create: {
            companyId,
            employeeId: emp.id,
            year: dto.year,
            leaveType: dto.leaveType,
            assignedDays: dto.assignedDays,
            updatedBy: updatedByUserId,
          },
        }),
      ),
    );

    const userIds = employees
      .map((e) => e.userId)
      .filter((id): id is string => Boolean(id));
    if (userIds.length > 0) {
      try {
        await this.prisma.notification.createMany({
          data: userIds.map((userId) => ({
            companyId,
            userId,
            title: 'Leave Quota Updated',
            message: `Your ${dto.leaveType} quota for ${dto.year} was updated to ${dto.assignedDays} day(s).`,
            type: 'LEAVE_QUOTA_UPDATED',
          })),
        });
      } catch {
        // Non-blocking
      }
    }

    return { updatedCount: employees.length };
  }

  async assignEmployeeQuotas(
    companyId: string,
    updatedByUserId: string,
    dto: AssignEmployeeQuotasDto,
  ) {
    if (!dto.quotas || dto.quotas.length === 0) {
      throw new BadRequestException('Enter at least one leave quota');
    }
    const emp = await this.prisma.employee.findFirst({
      where: { companyId, id: dto.employeeId, isActive: true },
      select: { id: true, firstName: true, lastName: true, userId: true },
    });
    if (!emp) {
      throw new NotFoundException('Active employee not found');
    }

    const yearStart = new Date(`${dto.year}-01-01T00:00:00.000Z`);
    const yearEnd = new Date(`${dto.year}-12-31T23:59:59.999Z`);
    const activeRequests = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId: emp.id,
        status: { in: ['APPROVED', 'PENDING'] },
        startDate: { gte: yearStart, lte: yearEnd },
      },
      select: { leaveType: true, days: true },
    });

    for (const q of dto.quotas) {
      const committed = activeRequests
        .filter((r) => r.leaveType === q.leaveType)
        .reduce((s, r) => s + Number(r.days || 0), 0);
      if (q.assignedDays < committed) {
        throw new BadRequestException(
          `Cannot set ${q.leaveType} to ${q.assignedDays}: ${committed} day(s) already used/pending`,
        );
      }
    }

    await this.prisma.$transaction(
      dto.quotas.map((q) =>
        this.prisma.leaveQuota.upsert({
          where: {
            employeeId_year_leaveType: {
              employeeId: emp.id,
              year: dto.year,
              leaveType: q.leaveType,
            },
          },
          update: {
            assignedDays: q.assignedDays,
            updatedBy: updatedByUserId,
          },
          create: {
            companyId,
            employeeId: emp.id,
            year: dto.year,
            leaveType: q.leaveType,
            assignedDays: q.assignedDays,
            updatedBy: updatedByUserId,
          },
        }),
      ),
    );

    if (emp.userId) {
      try {
        await this.prisma.notification.create({
          data: {
            companyId,
            userId: emp.userId,
            title: 'Leave Quota Updated',
            message: `Your leave quotas for ${dto.year} have been updated by HR.`,
            type: 'LEAVE_QUOTA_UPDATED',
          },
        });
      } catch {
        // Non-blocking
      }
    }

    return { updatedCount: dto.quotas.length };
  }

  async approveLeave(
    companyId: string,
    approverUserId: string,
    approverEmployeeId: string | null | undefined,
    leaveId: string,
  ) {
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, companyId },
      include: { employee: { select: { userId: true } } },
    });
    if (!leave) {
      throw new NotFoundException('Leave request not found');
    }
    if (approverEmployeeId && leave.employeeId === approverEmployeeId) {
      throw new ForbiddenException('You cannot approve your own leave request');
    }

    const leaveYear = new Date(leave.startDate).getUTCFullYear();
    const policy = LEAVE_POLICIES.find((p) => p.type === leave.leaveType);
    if (policy && policy.isPaid) {
      const [quota, approvedLeaves] = await Promise.all([
        this.prisma.leaveQuota.findUnique({
          where: {
            employeeId_year_leaveType: {
              employeeId: leave.employeeId,
              year: leaveYear,
              leaveType: leave.leaveType,
            },
          },
        }),
        this.prisma.leaveRequest.findMany({
          where: {
            employeeId: leave.employeeId,
            leaveType: leave.leaveType,
            status: 'APPROVED',
            startDate: {
              gte: new Date(`${leaveYear}-01-01T00:00:00.000Z`),
              lte: new Date(`${leaveYear}-12-31T23:59:59.999Z`),
            },
          },
          select: { days: true },
        }),
      ]);
      const assigned = quota ? Number(quota.assignedDays) : policy.annualQuota;
      const used = approvedLeaves.reduce((s, l) => s + Number(l.days || 0), 0);
      if (used + Number(leave.days || 0) > assigned) {
        throw new BadRequestException(
          `Cannot approve: insufficient ${leave.leaveType} quota (${assigned - used} remaining, ${leave.days} requested)`,
        );
      }
    }

    const updated = await this.prisma.leaveRequest.updateMany({
      where: { id: leaveId, companyId, status: 'PENDING' },
      data: {
        status: 'APPROVED',
        approvedBy: approverUserId,
        reviewedAt: new Date(),
      },
    });
    if (updated.count === 0) {
      throw new BadRequestException('Leave request has already been decided');
    }

    if (leave.employee?.userId) {
      try {
        await this.prisma.notification.create({
          data: {
            companyId,
            userId: leave.employee.userId,
            title: 'Leave Request Approved',
            message: `Your ${leave.leaveType} (${formatDateOnly(leave.startDate)} to ${formatDateOnly(leave.endDate)}) was approved.`,
            type: 'LEAVE_APPROVED',
          },
        });
      } catch {
        // Non-blocking
      }
    }

    const result = await this.prisma.leaveRequest.findUnique({ where: { id: leaveId } });
    return result ? omitDocumentPath(result) : null;
  }

  async rejectLeave(
    companyId: string,
    approverUserId: string,
    approverEmployeeId: string | null | undefined,
    leaveId: string,
    reason: string,
  ) {
    if (!reason || !reason.trim()) {
      throw new BadRequestException('Rejection reason is required');
    }
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, companyId },
      include: { employee: { select: { userId: true } } },
    });
    if (!leave) {
      throw new NotFoundException('Leave request not found');
    }
    if (approverEmployeeId && leave.employeeId === approverEmployeeId) {
      throw new ForbiddenException('You cannot reject your own leave request');
    }

    const updated = await this.prisma.leaveRequest.updateMany({
      where: { id: leaveId, companyId, status: 'PENDING' },
      data: {
        status: 'REJECTED',
        approvedBy: approverUserId,
        rejectReason: reason.trim(),
        reviewedAt: new Date(),
      },
    });
    if (updated.count === 0) {
      throw new BadRequestException('Leave request has already been decided');
    }

    if (leave.employee?.userId) {
      try {
        await this.prisma.notification.create({
          data: {
            companyId,
            userId: leave.employee.userId,
            title: 'Leave Request Rejected',
            message: `Your ${leave.leaveType} (${formatDateOnly(leave.startDate)} to ${formatDateOnly(leave.endDate)}) was rejected. Reason: ${reason.trim()}`,
            type: 'LEAVE_REJECTED',
          },
        });
      } catch {
        // Non-blocking
      }
    }

    const result = await this.prisma.leaveRequest.findUnique({ where: { id: leaveId } });
    return result ? omitDocumentPath(result) : null;
  }

  async getLeaveDocument(
    companyId: string,
    employeeId: string | null | undefined,
    isHrOrAdmin: boolean,
    leaveId: string,
  ) {
    const leave = await this.prisma.leaveRequest.findFirst({
      where: { id: leaveId, companyId },
    });
    if (!leave) {
      throw new NotFoundException('Leave request not found');
    }
    if (!isHrOrAdmin && leave.employeeId !== employeeId) {
      throw new ForbiddenException('Access denied to this document');
    }
    if (!leave.documentPath || !fs.existsSync(leave.documentPath)) {
      throw new NotFoundException('Supporting document not found');
    }
    return {
      filePath: path.resolve(leave.documentPath),
      fileName: leave.documentName || path.basename(leave.documentPath),
    };
  }

  async getCompanyHolidays(companyId: string, isHrOrAdmin: boolean) {
    return (this.prisma as any).companyHoliday.findMany({
      where: {
        companyId,
        ...(isHrOrAdmin ? {} : { status: 'PUBLISHED' }),
      },
      orderBy: { date: 'asc' },
    });
  }

  async createHolidayDraft(companyId: string, userId: string, dto: CreateHolidayDto) {
    const startObj = new Date(`${dto.date.slice(0, 10)}T00:00:00.000Z`);
    const endObj = new Date(`${(dto.endDate || dto.date).slice(0, 10)}T00:00:00.000Z`);
    if (endObj < startObj) {
      throw new BadRequestException('End date cannot be before start date');
    }
    const overlapping = await (this.prisma as any).companyHoliday.findFirst({
      where: {
        companyId,
        date: { lte: endObj },
        OR: [
          { endDate: { gte: startObj } },
          { endDate: null, date: { gte: startObj } },
        ],
      },
    });
    if (overlapping) {
      throw new BadRequestException(
        `Holiday dates overlap with "${overlapping.name}" (${formatDateOnly(overlapping.date)})`,
      );
    }
    return (this.prisma as any).companyHoliday.create({
      data: {
        companyId,
        name: dto.name.trim(),
        date: startObj,
        endDate: endObj,
        description: dto.description?.trim() || null,
        status: 'DRAFT',
        createdBy: userId,
      },
    });
  }

  async updateHolidayDraft(companyId: string, id: string, dto: UpdateHolidayDto) {
    const holiday = await (this.prisma as any).companyHoliday.findFirst({
      where: { id, companyId },
    });
    if (!holiday) throw new NotFoundException('Holiday not found');
    if (holiday.status !== 'DRAFT') {
      throw new BadRequestException('Only draft holidays can be edited');
    }
    const nextStart = dto.date ? new Date(`${dto.date.slice(0, 10)}T00:00:00.000Z`) : holiday.date;
    const nextEnd = dto.endDate
      ? new Date(`${dto.endDate.slice(0, 10)}T00:00:00.000Z`)
      : dto.date
        ? nextStart
        : holiday.endDate || nextStart;
    if (nextEnd < nextStart) {
      throw new BadRequestException('End date cannot be before start date');
    }
    const overlapping = await (this.prisma as any).companyHoliday.findFirst({
      where: {
        companyId,
        id: { not: id },
        date: { lte: nextEnd },
        OR: [
          { endDate: { gte: nextStart } },
          { endDate: null, date: { gte: nextStart } },
        ],
      },
    });
    if (overlapping) {
      throw new BadRequestException(
        `Holiday dates overlap with "${overlapping.name}" (${formatDateOnly(overlapping.date)})`,
      );
    }
    return (this.prisma as any).companyHoliday.update({
      where: { id },
      data: {
        name: dto.name?.trim() ?? holiday.name,
        date: nextStart,
        endDate: nextEnd,
        description: dto.description !== undefined ? dto.description.trim() || null : holiday.description,
      },
    });
  }

  async deleteHolidayDraft(companyId: string, id: string) {
    const holiday = await (this.prisma as any).companyHoliday.findFirst({
      where: { id, companyId },
    });
    if (!holiday) throw new NotFoundException('Holiday not found');
    if (holiday.status !== 'DRAFT') {
      throw new BadRequestException('Only draft holidays can be deleted');
    }
    await (this.prisma as any).companyHoliday.delete({ where: { id } });
    return { deleted: true };
  }

  async publishHolidays(companyId: string, dto: PublishHolidaysDto) {
    if (!dto.holidayIds || dto.holidayIds.length === 0) {
      throw new BadRequestException('Select at least one draft holiday to publish');
    }
    const drafts = await (this.prisma as any).companyHoliday.findMany({
      where: { companyId, id: { in: dto.holidayIds }, status: 'DRAFT' },
    });
    if (drafts.length === 0) {
      throw new BadRequestException('No draft holidays found to publish');
    }

    const affectedLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        companyId,
        status: { in: ['PENDING', 'APPROVED'] },
        OR: drafts.map((d: any) => ({
          startDate: { lte: d.endDate || d.date },
          endDate: { gte: d.date },
        })),
      },
      include: {
        employee: { select: { employeeCode: true, firstName: true, lastName: true } },
      },
    });

    if (affectedLeaves.length > 0 && !dto.recalculateExisting) {
      return {
        needsConfirmation: true,
        affectedLeaves: affectedLeaves.map((l) => ({
          id: l.id,
          employeeName: `${l.employee?.firstName || ''} ${l.employee?.lastName || ''}`.trim(),
          employeeCode: l.employee?.employeeCode,
          leaveType: l.leaveType,
          startDate: l.startDate,
          endDate: l.endDate,
          days: l.days,
          status: l.status,
        })),
      };
    }

    await (this.prisma as any).companyHoliday.updateMany({
      where: { id: { in: drafts.map((d: any) => d.id) }, companyId },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });

    if (affectedLeaves.length > 0 && dto.recalculateExisting) {
      const publishedAll = await (this.prisma as any).companyHoliday.findMany({
        where: { companyId, status: 'PUBLISHED' },
        select: { date: true, endDate: true },
      });
      const extraSet = expandHolidayDates(publishedAll);
      for (const lv of affectedLeaves) {
        const newDays = calculateWorkingDaysServer(
          formatDateOnly(lv.startDate),
          formatDateOnly(lv.endDate),
          lv.durationType || 'Full Day',
          extraSet,
        );
        await this.prisma.leaveRequest.update({
          where: { id: lv.id },
          data: { days: newDays },
        });
      }
    }

    const activeEmployees = await this.prisma.employee.findMany({
      where: { companyId, isActive: true, userId: { not: null } },
      select: { userId: true },
    });
    const userIds = activeEmployees.map((e) => e.userId).filter((id): id is string => Boolean(id));
    if (userIds.length > 0) {
      try {
        const notifRows = drafts.flatMap((d: any) => {
          const startStr = formatDateOnly(d.date);
          const endStr = d.endDate ? formatDateOnly(d.endDate) : startStr;
          const rangeStr = startStr === endStr ? startStr : `${startStr} to ${endStr}`;
          const days =
            Math.round(
              (new Date(`${endStr}T00:00:00.000Z`).getTime() -
                new Date(`${startStr}T00:00:00.000Z`).getTime()) /
                86400000,
            ) + 1;
          const desc = d.description ? ` — ${d.description}` : '';
          return userIds.map((userId) => ({
            companyId,
            userId,
            title: 'Company Holiday Published',
            message: `${d.name} (${rangeStr}, ${days} day${days === 1 ? '' : 's'})${desc}`,
            type: 'COMPANY_HOLIDAY_PUBLISHED',
          }));
        });
        await this.prisma.notification.createMany({ data: notifRows });
      } catch {
        // Non-blocking
      }
    }

    return {
      publishedCount: drafts.length,
      notifiedCount: userIds.length,
      needsConfirmation: false,
    };
  }

  async getSalaryFinance(employeeId: string | null | undefined) {
    if (!employeeId) {
      return {
        basicSalary: 0,
        advances: [],
        expenseClaims: [],
        payslips: [],
      };
    }

    const [employee, advances, expenseClaims, payslips] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: { basicSalary: true },
      }),
      this.prisma.advanceRequest.findMany({
        where: { employeeId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.expenseClaim.findMany({
        where: { employeeId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.payslip.findMany({
        where: { employeeId },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
      }),
    ]);

    return {
      basicSalary: employee?.basicSalary ?? 0,
      advances,
      expenseClaims,
      payslips,
    };
  }

  async getDashboardSummary(
    userId: string,
    companyId: string,
    tokenEmployeeId?: string | null,
  ) {
    const emp =
      (await this.prisma.employee.findFirst({
        where: { userId, companyId },
        include: {
          department: { select: { name: true } },
          designation: { select: { name: true } },
          team: { select: { name: true } },
          branch: { select: { name: true } },
        },
      })) ??
      (tokenEmployeeId
        ? await this.prisma.employee.findFirst({
            where: { id: tokenEmployeeId, companyId },
            include: {
              department: { select: { name: true } },
              designation: { select: { name: true } },
              team: { select: { name: true } },
              branch: { select: { name: true } },
            },
          })
        : null);

    if (!emp) {
      return {
        employee: null,
        attendanceToday: null,
        leaveSummary: null,
        latestPayslip: null,
        pendingClaimsCount: 0,
        projectsCount: 0,
      };
    }

    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = Number(parts.find((p) => p.type === 'year')?.value);
    const m = Number(parts.find((p) => p.type === 'month')?.value);
    const d = Number(parts.find((p) => p.type === 'day')?.value);
    const todayUtc = new Date(Date.UTC(y, m - 1, d));

    const [
      att,
      leaveBalances,
      pendingLeaveCount,
      latestPayslip,
      pendingClaimsCount,
      employeeProjects,
    ] = await Promise.all([
      this.prisma.attendance.findFirst({
        where: { employeeId: emp.id, date: todayUtc },
        select: {
          status: true,
          checkIn: true,
          checkOut: true,
          workHours: true,
          breakDuration: true,
          teaBreakDuration: true,
          lunchDuration: true,
        },
      }),
      this.getLeaveBalances(emp.id, y),
      this.prisma.leaveRequest.count({
        where: { employeeId: emp.id, status: 'PENDING' },
      }),
      this.prisma.payslip.findFirst({
        where: { employeeId: emp.id },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        select: { month: true, year: true, netSalary: true, status: true },
      }),
      this.prisma.expenseClaim.count({
        where: { employeeId: emp.id, status: 'PENDING' },
      }),
      this.prisma.project.findMany({
        where: {
          companyId,
          isArchived: false,
          OR: [
            { teamLeaderId: emp.id },
            { projectMembers: { some: { employeeId: emp.id } } },
            { tasks: { some: { assignedEmployeeId: emp.id } } },
          ],
        },
        select: { id: true },
      }),
    ]);

    let workMinutes: number | null = null;
    let breakMinutes: number | null = null;
    if (att) {
      breakMinutes =
        (att.breakDuration ?? 0) +
        (att.teaBreakDuration ?? 0) +
        (att.lunchDuration ?? 0);
      if (att.workHours !== null && att.workHours !== undefined) {
        workMinutes = Math.round(att.workHours * 60);
      } else if (att.checkIn) {
        const endMs = (att.checkOut ? new Date(att.checkOut) : new Date()).getTime();
        const elapsedMins = Math.round((endMs - new Date(att.checkIn).getTime()) / 60000);
        workMinutes = Math.max(0, elapsedMins - breakMinutes);
      }
    }

    const assignedPolicies = leaveBalances.filter((b: any) => !b.notAssigned && b.isPaid);
    const totalRemainingDays =
      assignedPolicies.length > 0
        ? assignedPolicies.reduce((sum: number, b: any) => sum + Number(b.remaining ?? 0), 0)
        : null;

    return {
      employee: {
        name: `${emp.firstName} ${emp.lastName}`.trim() || emp.employeeCode,
        employeeCode: emp.employeeCode,
        jobRole: emp.jobRole || emp.designation?.name || '—',
        team: emp.team?.name || emp.teamAssignment || emp.department?.name || '—',
        branch: emp.branch?.name || emp.workLocation || '—',
      },
      attendanceToday: att
        ? {
            status: att.status,
            checkIn: att.checkIn,
            checkOut: att.checkOut,
            workMinutes,
            breakMinutes,
          }
        : null,
      leaveSummary: {
        remainingDays: totalRemainingDays,
        pendingRequests: pendingLeaveCount,
      },
      latestPayslip: latestPayslip
        ? {
            month: latestPayslip.month,
            year: latestPayslip.year,
            netSalary: Number(latestPayslip.netSalary ?? 0),
            status: latestPayslip.status,
          }
        : null,
      pendingClaimsCount,
      projectsCount: employeeProjects.length,
    };
  }
}
