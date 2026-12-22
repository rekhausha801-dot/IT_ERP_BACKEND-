import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  private parseTimeToMinutes(t: string): number {
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) {
      throw new BadRequestException(`Invalid time format "${t}" (expected HH:mm)`);
    }
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      throw new BadRequestException(`Invalid time "${t}"`);
    }
    return hh * 60 + mm;
  }

  private getIstMonthBounds(dateStr?: string) {
    const base = dateStr ? new Date(`${dateStr}T00:00:00+05:30`) : new Date();
    const istStr = base.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const [y, m] = istStr.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, 1));
    const end = new Date(Date.UTC(y, m, 0));
    return { start, end, targetDate: new Date(`${istStr}T00:00:00.000Z`) };
  }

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

  async create(
    user: any,
    body: {
      date: string;
      fromTime: string;
      toTime: string;
      durationMinutes?: number;
      reason: string;
    },
  ) {
    const employeeId = user?.employeeId;
    const companyId = user?.companyId;
    if (!employeeId) {
      throw new BadRequestException('Employee profile not linked to user');
    }
    if (!body?.date || !body?.fromTime || !body?.toTime || !body?.reason?.trim()) {
      throw new BadRequestException('date, fromTime, toTime, and reason are required');
    }

    const fromMins = this.parseTimeToMinutes(body.fromTime);
    const toMins = this.parseTimeToMinutes(body.toTime);
    if (toMins <= fromMins) {
      throw new BadRequestException('toTime must be after fromTime');
    }
    const computedDuration = toMins - fromMins;
    if (
      body.durationMinutes !== undefined &&
      Number(body.durationMinutes) !== computedDuration
    ) {
      throw new BadRequestException(
        `durationMinutes (${body.durationMinutes}) must match time range (${computedDuration} mins)`,
      );
    }

    const { start, end, targetDate } = this.getIstMonthBounds(body.date);

    const monthlyCount = await this.prisma.permissionRequest.count({
      where: {
        companyId,
        employeeId,
        date: { gte: start, lte: end },
        status: { in: ['PENDING', 'APPROVED'] },
      },
    });
    if (monthlyCount >= 4) {
      throw new BadRequestException(
        'Monthly permission limit reached (maximum 4 per calendar month)',
      );
    }

    const sameDay = await this.prisma.permissionRequest.findMany({
      where: {
        companyId,
        employeeId,
        date: targetDate,
        status: { in: ['PENDING', 'APPROVED'] },
      },
    });
    for (const existing of sameDay) {
      const eFrom = this.parseTimeToMinutes(existing.fromTime);
      const eTo = this.parseTimeToMinutes(existing.toTime);
      if (fromMins < eTo && toMins > eFrom) {
        throw new BadRequestException(
          `Overlapping permission request exists (${existing.fromTime} - ${existing.toTime})`,
        );
      }
    }

    const created = await this.prisma.permissionRequest.create({
      data: {
        companyId,
        employeeId,
        date: targetDate,
        fromTime: body.fromTime,
        toTime: body.toTime,
        durationMinutes: computedDuration,
        reason: body.reason.trim(),
        status: 'PENDING',
      },
      include: {
        employee: { select: { firstName: true, lastName: true, employeeCode: true } },
      },
    });

    try {
      const empName = `${created.employee?.firstName || ''} ${created.employee?.lastName || ''}`.trim() || 'Employee';
      const hrUsers = await this.prisma.user.findMany({
        where: {
          companyId,
          isActive: true,
          id: { not: user.id },
          role: {
            name: {
              in: ['SUPER_ADMIN', 'Super Admin', 'ADMIN', 'Admin', 'HR_MANAGER', 'HR Manager', 'HR'],
            },
          },
        },
        select: { id: true },
      });
      if (hrUsers.length > 0) {
        await this.prisma.notification.createMany({
          data: hrUsers.map((u) => ({
            companyId,
            userId: u.id,
            title: 'Permission Request Submitted',
            message: `${empName} requested ${computedDuration} mins permission on ${body.date} (${body.fromTime} - ${body.toTime})`,
            type: 'info',
          })),
        });
      }
    } catch {
      // notification failure must not undo permission creation
    }

    return created;
  }

  async getMy(user: any) {
    const employeeId = user?.employeeId;
    const companyId = user?.companyId;
    if (!employeeId) {
      return { items: [], balance: { limit: 4, taken: 0, remaining: 4 } };
    }
    const { start, end } = this.getIstMonthBounds();
    const [items, taken] = await Promise.all([
      this.prisma.permissionRequest.findMany({
        where: { companyId, employeeId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.permissionRequest.count({
        where: {
          companyId,
          employeeId,
          date: { gte: start, lte: end },
          status: { in: ['PENDING', 'APPROVED'] },
        },
      }),
    ]);
    return {
      items,
      balance: {
        limit: 4,
        taken,
        remaining: Math.max(0, 4 - taken),
      },
    };
  }

  async getAll(user: any, status?: string) {
    if (!this.isHrOrAdmin(user)) {
      throw new ForbiddenException('Only HR/Admin can view all permission requests');
    }
    return this.prisma.permissionRequest.findMany({
      where: {
        companyId: user.companyId,
        ...(status ? { status: status.toUpperCase() } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            email: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approve(user: any, id: string, approveNote?: string) {
    if (!this.isHrOrAdmin(user)) {
      throw new ForbiddenException('Only HR/Admin can approve permission requests');
    }
    const req = await this.prisma.permissionRequest.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!req) throw new NotFoundException('Permission request not found');
    if (req.employeeId === user.employeeId) {
      throw new ForbiddenException('You cannot approve your own permission request');
    }
    if (req.status !== 'PENDING') {
      throw new BadRequestException('Only PENDING requests can be approved');
    }
    const updated = await this.prisma.permissionRequest.update({
      where: { id },
      data: {
        status: 'APPROVED',
        approveNote: approveNote?.trim() || null,
        reviewedBy: user.id,
        reviewedAt: new Date(),
      },
      include: { employee: { select: { userId: true } } },
    });

    try {
      if (updated.employee?.userId) {
        await this.prisma.notification.create({
          data: {
            companyId: user.companyId,
            userId: updated.employee.userId,
            title: 'Permission Request Approved',
            message: `Your permission request (${updated.fromTime} - ${updated.toTime}) was approved.${approveNote?.trim() ? ` Note: ${approveNote.trim()}` : ''}`,
            type: 'success',
          },
        });
      }
    } catch {
      // ignore notification failure
    }

    return updated;
  }

  async reject(user: any, id: string, rejectReason?: string) {
    if (!this.isHrOrAdmin(user)) {
      throw new ForbiddenException('Only HR/Admin can reject permission requests');
    }
    if (!rejectReason?.trim()) {
      throw new BadRequestException('rejectReason is required');
    }
    const req = await this.prisma.permissionRequest.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!req) throw new NotFoundException('Permission request not found');
    if (req.employeeId === user.employeeId) {
      throw new ForbiddenException('You cannot reject your own permission request');
    }
    if (req.status !== 'PENDING') {
      throw new BadRequestException('Only PENDING requests can be rejected');
    }
    const updated = await this.prisma.permissionRequest.update({
      where: { id },
      data: {
        status: 'REJECTED',
        rejectReason: rejectReason.trim(),
        reviewedBy: user.id,
        reviewedAt: new Date(),
      },
      include: { employee: { select: { userId: true } } },
    });

    try {
      if (updated.employee?.userId) {
        await this.prisma.notification.create({
          data: {
            companyId: user.companyId,
            userId: updated.employee.userId,
            title: 'Permission Request Rejected',
            message: `Your permission request (${updated.fromTime} - ${updated.toTime}) was rejected: ${rejectReason.trim()}`,
            type: 'warning',
          },
        });
      }
    } catch {
      // ignore notification failure
    }

    return updated;
  }
}
