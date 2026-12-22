import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class MissingPunchService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const nowIst = new Date(
      new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }),
    );
    const cutoffHour = Number(process.env.MISSING_PUNCH_CUTOFF_HOUR ?? 19);
    if (nowIst.getHours() >= cutoffHour) {
      await this.checkAndNotifyMissingPunchOuts().catch(() => {});
    }
  }

  @Cron('0 19 * * *', { timeZone: 'Asia/Kolkata' })
  async checkAndNotifyMissingPunchOuts() {
    const istDateStr = new Date().toLocaleDateString('en-CA', {
      timeZone: 'Asia/Kolkata',
    });
    const today = new Date(`${istDateStr}T00:00:00.000Z`);

    const openRecords = await this.prisma.attendance.findMany({
      where: {
        date: today,
        checkIn: { not: null },
        checkOut: null,
        status: { not: 'ON_LEAVE' },
      },
      include: {
        employee: {
          select: {
            id: true,
            userId: true,
            firstName: true,
            lastName: true,
            employeeCode: true,
          },
        },
      },
    });

    for (const rec of openRecords) {
      try {
        await this.prisma.missingPunchRequest.create({
          data: {
            companyId: rec.companyId,
            employeeId: rec.employeeId,
            attendanceId: rec.id,
            date: today,
            status: 'AWAITING_REASON',
            notifiedAt: new Date(),
          },
        });
      } catch {
        // Unique attendanceId already exists -> already notified today
        continue;
      }

      const empName =
        `${rec.employee?.firstName || ''} ${rec.employee?.lastName || ''}`.trim() ||
        'Employee';
      try {
        if (rec.employee?.userId) {
          await this.prisma.notification.create({
            data: {
              companyId: rec.companyId,
              userId: rec.employee.userId,
              title: 'Missing Punch Out',
              message: 'You have not punched out. Please submit the reason.',
              type: 'warning',
            },
          });
        }
        const hrUsers = await this.prisma.user.findMany({
          where: {
            companyId: rec.companyId,
            isActive: true,
            role: {
              name: {
                in: [
                  'SUPER_ADMIN',
                  'Super Admin',
                  'ADMIN',
                  'Admin',
                  'HR_MANAGER',
                  'HR Manager',
                  'HR',
                ],
              },
            },
          },
          select: { id: true },
        });
        if (hrUsers.length > 0) {
          await this.prisma.notification.createMany({
            data: hrUsers.map((u) => ({
              companyId: rec.companyId,
              userId: u.id,
              title: 'Missing Punch Out Alert',
              message: `${empName} has not punched out today.`,
              type: 'warning',
            })),
          });
        }
      } catch {
        // notification failure must not crash cron
      }
    }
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

  async submitReason(
    user: any,
    body: { reasonCategory: string; explanation: string; date?: string },
    file?: { originalname: string; filename: string },
  ) {
    if (!user?.employeeId) {
      throw new BadRequestException('Employee profile not linked to user');
    }
    if (!body?.reasonCategory?.trim() || !body?.explanation?.trim()) {
      throw new BadRequestException('reasonCategory and explanation are required');
    }
    if (body.explanation.trim().length < 10) {
      throw new BadRequestException('Explanation must be at least 10 characters');
    }
    const istDateStr =
      body.date ||
      new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const targetDate = new Date(`${istDateStr}T00:00:00.000Z`);

    const att = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: { employeeId: user.employeeId, date: targetDate },
      },
      include: { employee: { select: { firstName: true, lastName: true } } },
    });
    if (!att) {
      throw new BadRequestException('No attendance record found for this date');
    }

    const attachmentUrl = file
      ? `uploads/missing-punch-attachments/${file.filename}`
      : undefined;
    const attachmentName = file?.originalname || undefined;

    const saved = await this.prisma.missingPunchRequest.upsert({
      where: { attendanceId: att.id },
      create: {
        companyId: user.companyId,
        employeeId: user.employeeId,
        attendanceId: att.id,
        date: targetDate,
        reasonCategory: body.reasonCategory.trim(),
        explanation: body.explanation.trim(),
        attachmentUrl,
        attachmentName,
        status: 'PENDING',
      },
      update: {
        reasonCategory: body.reasonCategory.trim(),
        explanation: body.explanation.trim(),
        ...(attachmentUrl ? { attachmentUrl, attachmentName } : {}),
        status: 'PENDING',
      },
    });

    try {
      const empName =
        `${att.employee?.firstName || ''} ${att.employee?.lastName || ''}`.trim() ||
        'Employee';
      const hrUsers = await this.prisma.user.findMany({
        where: {
          companyId: user.companyId,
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
            companyId: user.companyId,
            userId: u.id,
            title: 'Missing Punch Reason Submitted',
            message: `${empName} submitted a missing punch-out reason (${body.reasonCategory}).`,
            type: 'info',
          })),
        });
      }
    } catch {
      // ignore
    }

    return saved;
  }

  async getAllForHr(user: any) {
    return this.prisma.missingPunchRequest.findMany({
      where: {
        companyId: user.companyId,
        ...(!this.isHrOrAdmin(user) ? { employeeId: user.employeeId } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async remind(user: any, id: string) {
    if (!this.isHrOrAdmin(user)) {
      throw new ForbiddenException('Only HR/Admin can send reminders');
    }
    const req = await this.prisma.missingPunchRequest.findFirst({
      where: { id, companyId: user.companyId },
      include: { employee: { select: { userId: true } } },
    });
    if (!req) throw new NotFoundException('Missing punch request not found');
    if (req.employee?.userId) {
      await this.prisma.notification.create({
        data: {
          companyId: user.companyId,
          userId: req.employee.userId,
          title: 'Missing Punch Out Reminder',
          message: 'Reminder from HR: Please submit your missing punch-out reason.',
          type: 'warning',
        },
      });
    }
    return { reminded: true };
  }

  async approve(
    user: any,
    id: string,
    correctedPunchOut: string,
    hrRemarks?: string,
  ) {
    if (!this.isHrOrAdmin(user)) {
      throw new ForbiddenException('Only HR/Admin can approve');
    }
    if (!correctedPunchOut?.trim()) {
      throw new BadRequestException('correctedPunchOut is required');
    }
    const req = await this.prisma.missingPunchRequest.findFirst({
      where: { id, companyId: user.companyId },
      include: { employee: { select: { userId: true } } },
    });
    if (!req) throw new NotFoundException('Missing punch request not found');
    if (req.employeeId === user.employeeId) {
      throw new ForbiddenException('You cannot approve your own request');
    }
    if (req.status !== 'PENDING') {
      throw new BadRequestException('Only PENDING requests can be approved');
    }

    const att = await this.prisma.attendance.findUnique({
      where: { id: req.attendanceId },
    });
    if (!att || !att.checkIn) {
      throw new BadRequestException('Original check-in record not found');
    }

    const dateStr = req.date.toISOString().slice(0, 10);
    const m = correctedPunchOut.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!m) {
      throw new BadRequestException('Invalid correctedPunchOut format (e.g. 06:30 PM or 18:30)');
    }
    let hh = Number(m[1]);
    const mm = Number(m[2]);
    const ampm = m[3]?.toUpperCase();
    if (ampm === 'PM' && hh < 12) hh += 12;
    if (ampm === 'AM' && hh === 12) hh = 0;
    const hhStr = String(hh).padStart(2, '0');
    const mmStr = String(mm).padStart(2, '0');
    const checkOutDate = new Date(`${dateStr}T${hhStr}:${mmStr}:00+05:30`);
    if (isNaN(checkOutDate.getTime()) || checkOutDate.getTime() <= att.checkIn.getTime()) {
      throw new BadRequestException('Corrected punch-out time must be after check-in');
    }

    const workHours = Number(
      ((checkOutDate.getTime() - att.checkIn.getTime()) / (1000 * 60 * 60)).toFixed(2),
    );
    const netHours = Math.max(0, workHours - (att.breakDuration || 0) / 60);
    const status =
      netHours >= 8
        ? att.status === 'LATE'
          ? 'LATE'
          : 'PRESENT'
        : netHours >= 4
          ? 'HALF_DAY'
          : 'ABSENT';
    const overtime = netHours > 8 ? Number((netHours - 8).toFixed(2)) : 0;

    const [updated] = await this.prisma.$transaction([
      this.prisma.missingPunchRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          correctedPunchOut: correctedPunchOut.trim(),
          hrRemarks: hrRemarks?.trim() || null,
          reviewedBy: user.id,
          reviewedAt: new Date(),
        },
      }),
      this.prisma.attendance.update({
        where: { id: att.id },
        data: {
          checkOut: checkOutDate,
          workHours,
          status,
        },
      }),
    ]);

    try {
      if (req.employee?.userId) {
        await this.prisma.notification.create({
          data: {
            companyId: user.companyId,
            userId: req.employee.userId,
            title: 'Missing Punch Out Approved',
            message: `Your missing punch-out request was approved (${correctedPunchOut}).`,
            type: 'success',
          },
        });
      }
    } catch {
      // ignore
    }

    return updated;
  }

  async reject(user: any, id: string, hrRemarks: string) {
    if (!this.isHrOrAdmin(user)) {
      throw new ForbiddenException('Only HR/Admin can reject');
    }
    if (!hrRemarks?.trim()) {
      throw new BadRequestException('Rejection reason is required');
    }
    const req = await this.prisma.missingPunchRequest.findFirst({
      where: { id, companyId: user.companyId },
      include: { employee: { select: { userId: true } } },
    });
    if (!req) throw new NotFoundException('Missing punch request not found');

    const updated = await this.prisma.missingPunchRequest.update({
      where: { id },
      data: {
        status: 'REJECTED',
        hrRemarks: hrRemarks.trim(),
        reviewedBy: user.id,
        reviewedAt: new Date(),
      },
    });

    try {
      if (req.employee?.userId) {
        await this.prisma.notification.create({
          data: {
            companyId: user.companyId,
            userId: req.employee.userId,
            title: 'Missing Punch Out Rejected',
            message: `Your missing punch-out request was rejected: ${hrRemarks.trim()}`,
            type: 'warning',
          },
        });
      }
    } catch {
      // ignore
    }

    return updated;
  }

  async getAttachment(user: any, id: string) {
    const req = await this.prisma.missingPunchRequest.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!req || !req.attachmentUrl) {
      throw new NotFoundException('Attachment not found');
    }
    if (!this.isHrOrAdmin(user) && req.employeeId !== user.employeeId) {
      throw new ForbiddenException('Access denied to this attachment');
    }
    return req;
  }
}
