import { Injectable, MessageEvent } from '@nestjs/common';
import { Observable, Subject, filter, map } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';

export type AttendanceActionType =
  | 'punch_in'
  | 'punch_out'
  | 'break_start'
  | 'break_end'
  | 'lunch_start'
  | 'lunch_end'
  | 'ot_in'
  | 'ot_out';

const ACTION_LABELS: Record<AttendanceActionType, string> = {
  punch_in: 'punch in',
  punch_out: 'punch out',
  break_start: 'break start',
  break_end: 'break end',
  lunch_start: 'lunch start',
  lunch_end: 'lunch end',
  ot_in: 'OT in',
  ot_out: 'OT out',
};

@Injectable()
export class AttendanceAlertsService {
  private readonly alerts$ = new Subject<{ companyId: string; data: any }>();

  constructor(private readonly prisma: PrismaService) {}

  async createAndEmit(params: {
    companyId: string;
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    action: AttendanceActionType;
    isLate?: boolean;
  }) {
    const firstName =
      String(params.employeeName || 'Employee').trim().split(/\s+/)[0] ||
      'Employee';
    const label = ACTION_LABELS[params.action] || params.action;
    const message =
      params.action === 'punch_in' && params.isLate
        ? `${firstName} ${label} (late)`
        : `${firstName} ${label}`;

    const alert = await this.prisma.attendanceAlert.create({
      data: {
        companyId: params.companyId,
        employeeId: params.employeeId,
        employeeCode: params.employeeCode,
        employeeName: params.employeeName,
        action: params.action,
        message,
        isLate: Boolean(params.isLate),
        readBy: [],
      },
    });

    this.alerts$.next({ companyId: params.companyId, data: alert });
    return alert;
  }

  streamForCompany(companyId: string): Observable<MessageEvent> {
    return this.alerts$.asObservable().pipe(
      filter((evt) => evt.companyId === companyId),
      map((evt) => ({ data: evt.data }) as MessageEvent),
    );
  }

  async getAlerts(companyId: string, limit = 50, offset = 0) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    return this.prisma.attendanceAlert.findMany({
      where: { companyId },
      orderBy: { timestamp: 'desc' },
      take: safeLimit,
      skip: safeOffset,
    });
  }

  async markAsRead(companyId: string, alertId: string, userId: string) {
    const alert = await this.prisma.attendanceAlert.findFirst({
      where: { id: alertId, companyId },
    });
    if (!alert) return { updated: false };
    if (alert.readBy.includes(userId)) return alert;
    return this.prisma.attendanceAlert.update({
      where: { id: alertId },
      data: { readBy: { push: userId } },
    });
  }

  async markAllAsRead(companyId: string, userId: string) {
    const unread = await this.prisma.attendanceAlert.findMany({
      where: { companyId, NOT: { readBy: { has: userId } } },
      select: { id: true },
    });
    await Promise.all(
      unread.map((a) =>
        this.prisma.attendanceAlert.update({
          where: { id: a.id },
          data: { readBy: { push: userId } },
        }),
      ),
    );
    return { updated: unread.length };
  }
}
