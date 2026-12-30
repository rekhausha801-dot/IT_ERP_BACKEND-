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
        source: 'Web Portal',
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

  async getHrRegister(
    companyId: string,
    opts?: { date?: string; search?: string; departmentId?: string },
  ) {
    const targetStr = opts?.date || new Date().toISOString().slice(0, 10);
    const [y, m, d] = targetStr.split('-').map(Number);
    const dayStart = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
    const dayEnd = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));

    const now = new Date();
    const todayStr = new Date(now.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
    const isToday = targetStr === todayStr;
    const nowIstMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;

    const [employees, attendances, approvedLeaves, holidays, empShifts, lastPresents] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          companyId,
          isActive: true,
          OR: [{ joiningDate: null }, { joiningDate: { lte: dayEnd } }],
          ...(opts?.departmentId ? { departmentId: opts.departmentId } : {}),
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          department: { select: { id: true, name: true } },
        },
        orderBy: { employeeCode: 'asc' },
      }),
      this.prisma.attendance.findMany({
        where: { companyId, date: { gte: dayStart, lte: dayEnd } },
        select: {
          employeeId: true,
          date: true,
          checkIn: true,
          checkOut: true,
          status: true,
          source: true,
          location: true,
          lunchDuration: true,
          teaBreakDuration: true,
          breakDuration: true,
          otIn: true,
          otOut: true,
          otStatus: true,
          otApprovedBy: true,
          otApprovedAt: true,
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: { companyId, status: 'APPROVED', startDate: { lte: dayEnd }, endDate: { gte: dayStart } },
        select: { employeeId: true },
      }),
      this.prisma.companyHoliday.findMany({
        where: { companyId, status: 'PUBLISHED', date: { gte: dayStart, lte: dayEnd } },
        select: { name: true },
      }),
      this.prisma.employeeShift.findMany({
        where: { companyId },
        include: { shift: true },
      }),
      this.prisma.attendance.findMany({
        where: { companyId, date: { lt: dayStart }, checkIn: { not: null } },
        orderBy: { date: 'desc' },
        select: { employeeId: true, date: true },
      }),
    ]);

    const attMap = new Map(attendances.map((a) => [a.employeeId, a]));
    const leaveSet = new Set(approvedLeaves.map((l) => l.employeeId));
    const isHoliday = holidays.length > 0;
    const isWeekOff = dayStart.getUTCDay() === 0;
    const shiftMap = new Map(empShifts.map((s: any) => [s.employeeId, s.shift]));
    const lastPresentMap = new Map<string, string>();
    for (const lp of lastPresents) {
      if (!lastPresentMap.has(lp.employeeId)) {
        lastPresentMap.set(lp.employeeId, new Date(lp.date).toISOString().slice(0, 10));
      }
    }

    const parseTimeToMinutes = (t?: string | null, fallback = 570) => {
      if (!t) return fallback;
      const [hh, mm] = t.split(':').map(Number);
      return Number.isFinite(hh) && Number.isFinite(mm) ? hh * 60 + mm : fallback;
    };

    const search = (opts?.search || '').trim().toLowerCase();

    const rows = employees
      .map((emp) => {
        const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode;
        const shift = shiftMap.get(emp.id);
        const shiftStartStr = shift?.startTime || '09:30';
        const shiftEndStr = shift?.endTime || '18:30';
        const graceMinutes = Number(shift?.graceMinutes ?? 10);
        const shiftStartMin = parseTimeToMinutes(shiftStartStr, 570);
        const shiftEndMin = parseTimeToMinutes(shiftEndStr, 1110);

        const att = attMap.get(emp.id);
        const dateStr = att?.date ? new Date(att.date).toISOString().slice(0, 10) : targetStr;
        const checkIn = att?.checkIn ? new Date(att.checkIn) : null;
        const checkOut = att?.checkOut ? new Date(att.checkOut) : null;

        const lunchBreakMins = Number(att?.lunchDuration ?? 0);
        const teaBreakMins = Number(att?.teaBreakDuration ?? 0);
        const totalBreakMins = Number(
          att?.breakDuration ?? lunchBreakMins + teaBreakMins,
        );
        const grossSec =
          checkIn && checkOut
            ? Math.max(0, Math.floor((checkOut.getTime() - checkIn.getTime()) / 1000))
            : null;
        const netSec =
          grossSec !== null ? Math.max(0, grossSec - totalBreakMins * 60) : null;

        let lateByMinutes = 0;
        let isLate = false;
        let status = 'Absent';

        if (checkIn) {
          const checkInIstMin = (checkIn.getUTCHours() * 60 + checkIn.getUTCMinutes() + 330) % 1440;
          if (checkInIstMin > shiftStartMin + graceMinutes) {
            lateByMinutes = checkInIstMin - shiftStartMin;
            isLate = true;
          }
          if (checkOut) {
            const netHoursNum = (netSec ?? 0) / 3600;
            if (netHoursNum < 4) {
              status = 'Absent';
            } else if (netHoursNum < 8) {
              status = 'Half Day';
            } else {
              status = 'Present';
            }
          } else {
            status = isLate ? 'Late' : 'Present';
          }
        } else if (isHoliday) {
          status = 'Holiday';
        } else if (isWeekOff) {
          status = 'Week Off';
        } else if (leaveSet.has(emp.id)) {
          status = 'On Leave';
        } else if (isToday && nowIstMinutes < shiftEndMin) {
          status = 'Not Checked In';
        } else {
          status = 'Absent';
        }

        const fmtMins = (m: number) => `${Math.floor(m / 60)}h ${m % 60}m`;
        const otSec =
          att?.otIn && att?.otOut
            ? Math.max(
                0,
                Math.floor(
                  (new Date(att.otOut).getTime() - new Date(att.otIn).getTime()) / 1000,
                ),
              )
            : 0;
        const grossHours = grossSec !== null ? fmtMins(Math.floor(grossSec / 60)) : '--';
        const netHours = netSec !== null ? fmtMins(Math.floor(netSec / 60)) : '--';
        const otHours = fmtMins(Math.floor(otSec / 60));
        const overallHours =
          netSec !== null || otSec > 0
            ? fmtMins(Math.floor(((netSec ?? 0) + otSec) / 60))
            : '--';
        const otStatus =
          att?.otStatus === 'Approved' || att?.otStatus === 'Rejected'
            ? att.otStatus
            : att?.otIn && !att?.otOut
              ? 'In Progress'
              : att?.otIn && att?.otOut
                ? 'Pending'
                : null;
        const workingHours = overallHours;

        return {
          key: emp.id,
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          date: dateStr,
          source: att?.source || att?.location || null,
          lunchBreakMins: Number(att?.lunchDuration ?? 0),
          teaBreakMins: Number(att?.teaBreakDuration ?? 0),
          totalBreakMins: Number(
            att?.breakDuration ??
              Number(att?.lunchDuration ?? 0) + Number(att?.teaBreakDuration ?? 0),
          ),
          otIn: att?.otIn ?? null,
          otOut: att?.otOut ?? null,
          otStatus,
          otApprovedBy: att?.otApprovedBy ?? null,
          otApprovedAt: att?.otApprovedAt ?? null,
          grossHours,
          netHours,
          otHours,
          overallHours,
          name,
          department: emp.department?.name || '--',
          departmentId: emp.department?.id || null,
          shift: `${shiftStartStr} - ${shiftEndStr}`,
          shiftStart: shiftStartStr,
          checkIn: checkIn ? checkIn.toISOString() : null,
          checkOut: checkOut ? checkOut.toISOString() : null,
          workingHours,
          status,
          lateByMinutes,
          lastPresentDate: lastPresentMap.get(emp.id) || null,
        };
      })
      .filter((r) =>
        search
          ? r.name.toLowerCase().includes(search) ||
            r.employeeCode.toLowerCase().includes(search) ||
            r.department.toLowerCase().includes(search)
          : true,
      );

    const lateArrivals = rows.filter((r) => r.lateByMinutes > 0).sort((a, b) => b.lateByMinutes - a.lateByMinutes);
    const absentees = rows.filter((r) => r.status === 'Absent');

    return {
      date: targetStr,
      daily: rows,
      lateArrivals,
      absentees,
    };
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
