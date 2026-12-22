import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AdminAttendanceQueryDto,
  AttendanceCorrectionDto,
  AttendanceHistoryQueryDto,
  CheckInOutDto,
} from './dto/attendance.dto';

@Injectable()
export class AttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveEmployeeId(
    companyId: string | undefined,
    employeeId: string | null | undefined,
    userId?: string,
    userEmail?: string,
  ): Promise<string> {
    if (employeeId) return employeeId;
    if (companyId && (userId || userEmail)) {
      const orConds: any[] = [];
      if (userId) orConds.push({ userId });
      if (userEmail) orConds.push({ email: userEmail });
      const emp = await this.prisma.employee.findFirst({
        where: { companyId, OR: orConds },
        select: { id: true, userId: true },
      });
      if (emp) {
        if (!emp.userId && userId) {
          await this.prisma.employee.update({
            where: { id: emp.id },
            data: { userId },
          });
        }
        return emp.id;
      }
    }
    throw new BadRequestException('Employee profile not linked to user');
  }

  async checkIn(
    companyId: string,
    employeeId: string | null | undefined,
    dto: CheckInOutDto,
    userId?: string,
    userEmail?: string,
  ) {
    const resolvedEmployeeId = await this.resolveEmployeeId(companyId, employeeId, userId, userEmail);
    employeeId = resolvedEmployeeId;

    const today = this.getTodayDate();
    const existing = await this.prisma.attendance.findUnique({
      where: { employeeId_date: { employeeId, date: today } },
    });

    if (existing?.checkIn) {
      throw new BadRequestException('Already checked in today');
    }

    const now = new Date();
    return this.prisma.attendance.upsert({
      where: { employeeId_date: { employeeId, date: today } },
      update: {
        checkIn: now,
        status: 'PRESENT',
        location: dto.location,
        notes: dto.notes,
      },
      create: {
        companyId,
        employeeId,
        date: today,
        checkIn: now,
        status: 'PRESENT',
        location: dto.location ?? 'Office',
        notes: dto.notes,
      },
    });
  }

  async checkOut(
    employeeId: string | null | undefined,
    dto: CheckInOutDto,
    companyId?: string,
    userId?: string,
    userEmail?: string,
  ) {
    const resolvedEmployeeId = await this.resolveEmployeeId(companyId, employeeId, userId, userEmail);
    employeeId = resolvedEmployeeId;

    const today = this.getTodayDate();
    const existing = await this.prisma.attendance.findUnique({
      where: { employeeId_date: { employeeId, date: today } },
    });

    if (!existing || !existing.checkIn) {
      throw new BadRequestException('No check-in record found for today');
    }
    if (existing.checkOut) {
      throw new BadRequestException('Already checked out');
    }

    const now = new Date();
    let teaBreakDuration = existing.teaBreakDuration || 0;
    let lunchDuration = existing.lunchDuration || 0;

    const openTeaStart = this.activeBreakStarts.get(`${existing.id}:break`);
    if (openTeaStart) {
      this.activeBreakStarts.delete(`${existing.id}:break`);
      teaBreakDuration += Math.max(1, Math.round((now.getTime() - openTeaStart) / 60000));
    }
    const openLunchStart = this.activeBreakStarts.get(`${existing.id}:lunch`);
    if (openLunchStart) {
      this.activeBreakStarts.delete(`${existing.id}:lunch`);
      lunchDuration += Math.max(1, Math.round((now.getTime() - openLunchStart) / 60000));
    }
    const breakDuration = teaBreakDuration + lunchDuration;

    const workHours = Number(
      ((now.getTime() - existing.checkIn.getTime()) / (1000 * 60 * 60)).toFixed(2),
    );
    const netHours = Math.max(0, workHours - breakDuration / 60);
    const status =
      netHours >= 8
        ? existing.status === 'LATE'
          ? 'LATE'
          : 'PRESENT'
        : netHours >= 4
          ? 'HALF_DAY'
          : 'ABSENT';
    const overtime = netHours > 8 ? Number((netHours - 8).toFixed(2)) : 0;

    return this.prisma.attendance.update({
      where: { id: existing.id },
      data: {
        checkOut: now,
        teaBreakDuration,
        lunchDuration,
        breakDuration,
        workHours,
        overtime,
        status,
        ...(dto.location ? { location: dto.location } : {}),
        ...(dto.notes ? { notes: dto.notes } : {}),
      },
    });
  }

  async getMyToday(employeeId: string | null | undefined) {
    if (!employeeId) {
      return { employee: null, attendance: null, isCheckedIn: false, isCheckedOut: false };
    }

    const today = this.getTodayDate();
    const [employee, attendance] = await Promise.all([
      this.prisma.employee.findUnique({
        where: { id: employeeId },
        include: { department: true, designation: true },
      }),
      this.prisma.attendance.findUnique({
        where: { employeeId_date: { employeeId, date: today } },
      }),
    ]);

    return {
      employee,
      attendance,
      isCheckedIn: Boolean(attendance?.checkIn),
      isCheckedOut: Boolean(attendance?.checkOut),
    };
  }

  async getMyHistory(
    employeeId: string | null | undefined,
    query: AttendanceHistoryQueryDto,
  ) {
    if (!employeeId) {
      return [];
    }

    const now = new Date();
    const year = query.year ?? now.getFullYear();
    const month = query.month ?? now.getMonth() + 1;
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0));

    return this.prisma.attendance.findMany({
      where: {
        employeeId,
        date: { gte: startDate, lte: endDate },
      },
      orderBy: { date: 'desc' },
    });
  }

  async getAdminSummary(companyId: string, dateStr?: string) {
    const targetDate = dateStr ? new Date(dateStr) : this.getTodayDate();

    const [totalEmployees, presentToday, onLeave, halfDay] = await Promise.all([
      this.prisma.employee.count({ where: { companyId, isActive: true } }),
      this.prisma.attendance.count({
        where: { companyId, date: targetDate, status: 'PRESENT' },
      }),
      this.prisma.attendance.count({
        where: { companyId, date: targetDate, status: 'ON_LEAVE' },
      }),
      this.prisma.attendance.count({
        where: { companyId, date: targetDate, status: 'HALF_DAY' },
      }),
    ]);

    const absentToday = Math.max(0, totalEmployees - presentToday - onLeave - halfDay);
    const attendanceRate =
      totalEmployees > 0
        ? Number(((presentToday / totalEmployees) * 100).toFixed(1))
        : 0;

    return {
      date: targetDate.toISOString().split('T')[0],
      totalEmployees,
      presentToday,
      absentToday,
      onLeave,
      lateArrivals: 0,
      halfDay,
      attendanceRate,
    };
  }

  async getAdminAll(companyId: string, query: AdminAttendanceQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.AttendanceWhereInput = {
      companyId,
      ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.date ? { date: new Date(query.date) } : {}),
      ...(query.fromDate || query.toDate
        ? {
            date: {
              ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
              ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.attendance.findMany({
        where,
        skip,
        take: limit,
        include: {
          employee: {
            select: {
              id: true,
              employeeCode: true,
              firstName: true,
              lastName: true,
              email: true,
              phone: true,
              department: { select: { id: true, name: true } },
              designation: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { date: 'desc' },
      }),
      this.prisma.attendance.count({ where }),
    ]);

    return {
      data: items.map((r) => ({
        ...r,
        isOnBreak: this.activeBreakStarts.has(`${r.id}:break`),
        isOnLunch: this.activeBreakStarts.has(`${r.id}:lunch`),
      })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async correctAttendance(
    companyId: string,
    id: string,
    dto: AttendanceCorrectionDto,
  ) {
    const existing = await this.prisma.attendance.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Attendance record not found');
    }

    return this.prisma.attendance.update({
      where: { id },
      data: {
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.checkIn ? { checkIn: new Date(dto.checkIn) } : {}),
        ...(dto.checkOut ? { checkOut: new Date(dto.checkOut) } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });
  }

  private readonly activeBreakStarts = new Map<string, number>();

  async recordBreakOrOt(
    companyId: string,
    employeeId: string | null | undefined,
    action: string,
  ) {
    if (!employeeId) {
      throw new BadRequestException('Employee profile not linked to user');
    }
    const today = this.getTodayDate();
    const record = await this.prisma.attendance.findFirst({
      where: { companyId, employeeId, date: today },
      include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
    });
    if (!record || !record.checkIn) {
      throw new BadRequestException('Punch in first before recording break, lunch, or OT');
    }
    const isOt = action === 'ot_in' || action === 'ot_out';
    if (!isOt && record.checkOut) {
      throw new BadRequestException('Cannot record break or lunch after punch out');
    }
    if (isOt && !record.checkOut) {
      throw new BadRequestException('Punch out first before starting Overtime');
    }

    const typeKey = action.startsWith('break')
      ? 'break'
      : action.startsWith('lunch')
        ? 'lunch'
        : 'ot';

    if (typeKey === 'ot') {
      if (action === 'ot_in') {
        if (record.otIn) {
          throw new BadRequestException('OT Punch In already recorded for today');
        }
        return this.prisma.attendance.update({
          where: { id: record.id },
          data: { otIn: new Date() },
          include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
        });
      }
      if (!record.otIn) {
        throw new BadRequestException('No active OT session to punch out');
      }
      if (record.otOut) {
        throw new BadRequestException('OT Punch Out already recorded for today');
      }
      const now = new Date();
      const elapsedMins = Math.max(1, Math.round((now.getTime() - record.otIn.getTime()) / 60000));
      const addedHours = Number((elapsedMins / 60).toFixed(2));
      return this.prisma.attendance.update({
        where: { id: record.id },
        data: {
          otOut: now,
          overtime: Number(record.overtime || 0) + addedHours,
        },
        include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
      });
    }

    const mapKey = `${record.id}:${typeKey}`;

    if (action.endsWith('_start') || action === 'ot_in') {
      if (this.activeBreakStarts.has(mapKey)) {
        throw new BadRequestException(`${typeKey} is already active`);
      }
      this.activeBreakStarts.set(mapKey, Date.now());
      return record;
    }

    const startedAt = this.activeBreakStarts.get(mapKey);
    if (!startedAt) {
      throw new BadRequestException(`No active ${typeKey} session to end`);
    }
    this.activeBreakStarts.delete(mapKey);
    const elapsedMins = Math.max(1, Math.round((Date.now() - startedAt) / 60000));

    const teaBreakDuration =
      (record.teaBreakDuration || 0) + (typeKey === 'break' ? elapsedMins : 0);
    const lunchDuration =
      (record.lunchDuration || 0) + (typeKey === 'lunch' ? elapsedMins : 0);

    return this.prisma.attendance.update({
      where: { id: record.id },
      data: {
        teaBreakDuration,
        lunchDuration,
        breakDuration: teaBreakDuration + lunchDuration,
      },
      include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
    });
  }

  private getTodayDate(): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
}
