import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CalendarAudience,
  EventCategory,
  EventPriority,
  EventStatus,
  EventVisibility,
  Prisma,
  ReminderOffset,
} from '@prisma/client';
import { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEventDto, QueryEventDto, UpdateEventDto } from './dto/event.dto';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

@Injectable()
export class EventsService {
  constructor(private readonly prisma: PrismaService) {}

  private toUtcFromIst(dateStr: string, timeStr: string): Date {
    const [year, month, day] = dateStr.split('-').map(Number);
    const [hour, minute] = timeStr.split(':').map(Number);
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - IST_OFFSET_MS;
    return new Date(utcMs);
  }

  private getReminderMinutes(offset?: ReminderOffset): number | null {
    switch (offset) {
      case ReminderOffset.AT_TIME:
        return 0;
      case ReminderOffset.MIN_5:
        return 5;
      case ReminderOffset.MIN_15:
        return 15;
      case ReminderOffset.MIN_30:
        return 30;
      case ReminderOffset.HOUR_1:
        return 60;
      case ReminderOffset.DAY_1:
        return 1440;
      default:
        return null;
    }
  }

  private isAdmin(user: AuthenticatedUser): boolean {
    const role = user.roleName.toLowerCase();
    return role === 'super admin' || role === 'superadmin' || role === 'admin' || role === 'company_admin';
  }

  private buildAccessWhere(user: AuthenticatedUser): Prisma.EventWhereInput {
    if (this.isAdmin(user)) {
      return { companyId: user.companyId, deletedAt: null };
    }
    return {
      companyId: user.companyId,
      deletedAt: null,
      OR: [
        { visibility: EventVisibility.COMPANY },
        { organizerId: user.id },
        { createdBy: user.id },
        { participants: { some: { userId: user.id } } },
      ],
    };
  }

  async create(user: AuthenticatedUser, dto: CreateEventDto) {
    const startUtc = this.toUtcFromIst(dto.date, dto.startTime);
    let endUtc = this.toUtcFromIst(dto.date, dto.endTime);

    if (endUtc <= startUtc) {
      throw new BadRequestException('End time must be after start time');
    }

    const organizer = await this.prisma.user.findFirst({
      where: { id: dto.organizerId, companyId: user.companyId, isActive: true },
    });
    if (!organizer) {
      throw new BadRequestException('Organizer not found in your company');
    }

    const effectiveVisibility = dto.visibility ?? EventVisibility.DEPARTMENT;
    const effectiveDepartmentId = dto.departmentId?.trim() || null;

    if (effectiveVisibility === EventVisibility.DEPARTMENT && !effectiveDepartmentId) {
      throw new BadRequestException('Department is required when visibility is DEPARTMENT');
    }

    if (effectiveDepartmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: effectiveDepartmentId, companyId: user.companyId },
      });
      if (!dept) throw new BadRequestException('Invalid departmentId');
    }

    if (dto.projectId) {
      const proj = await this.prisma.project.findFirst({
        where: { id: dto.projectId, companyId: user.companyId },
      });
      if (!proj) throw new BadRequestException('Invalid projectId');
    }

    if (dto.clientId) {
      const client = await this.prisma.client.findFirst({
        where: { id: dto.clientId, companyId: user.companyId },
      });
      if (!client) throw new BadRequestException('Invalid clientId');
    }

    const participantSet = new Set<string>(dto.participantIds ?? []);

    if (dto.inviteAllEmployees) {
      const companyUsers = await this.prisma.user.findMany({
        where: { companyId: user.companyId, isActive: true },
        select: { id: true },
      });
      companyUsers.forEach((u) => participantSet.add(u.id));
    }

    if (dto.departmentIds?.length) {
      const deptEmployees = await this.prisma.employee.findMany({
        where: {
          companyId: user.companyId,
          departmentId: { in: dto.departmentIds },
          isActive: true,
          userId: { not: null },
        },
        select: { userId: true },
      });
      deptEmployees.forEach((e) => {
        if (e.userId) participantSet.add(e.userId);
      });
    }

    const participantIds = Array.from(participantSet);
    if (participantIds.length > 0) {
      const count = await this.prisma.user.count({
        where: { id: { in: participantIds }, companyId: user.companyId, isActive: true },
      });
      if (count !== participantIds.length) {
        throw new BadRequestException('One or more participants are invalid');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const event = await tx.event.create({
        data: {
          companyId: user.companyId,
          title: dto.title.trim(),
          category: dto.category,
          eventType: dto.eventType,
          priority: dto.priority,
          description: dto.description ?? '',
          eventDate: new Date(`${dto.date}T00:00:00.000Z`),
          startTime: startUtc,
          endTime: endUtc,
          organizerId: dto.organizerId,
          departmentId: effectiveDepartmentId,
          projectId: dto.projectId ?? null,
          clientId: dto.clientId ?? null,
          location: dto.location ?? null,
          meetingLink: dto.meetingLink ?? null,
          reminder: dto.reminder ?? ReminderOffset.MIN_15,
          recurrence: dto.recurrence ?? 'NONE',
          recurrenceRule: dto.recurrenceRule ?? null,
          recurrenceEndDate: dto.recurrenceEndDate
            ? new Date(`${dto.recurrenceEndDate}T00:00:00.000Z`)
            : null,
          visibility: effectiveVisibility,
          calendarAudience: dto.calendarAudience ?? CalendarAudience.TEAM_EVENTS,
          status: EventStatus.SCHEDULED,
          createdBy: user.id,
        },
      });

      if (participantIds.length > 0) {
        await tx.eventParticipant.createMany({
          data: participantIds.map((userId) => ({ eventId: event.id, userId })),
          skipDuplicates: true,
        });
      }

      const minutesBefore = this.getReminderMinutes(event.reminder);
      if (minutesBefore !== null) {
        const remindAt = new Date(startUtc.getTime() - minutesBefore * 60 * 1000);
        const targetUsers = Array.from(new Set([dto.organizerId, ...participantIds]));
        await tx.eventReminder.createMany({
          data: targetUsers.map((userId) => ({
            eventId: event.id,
            userId,
            remindAt,
          })),
          skipDuplicates: true,
        });
      }

      await tx.eventActivityLog.create({
        data: {
          eventId: event.id,
          userId: user.id,
          action: 'CREATED',
          description: `Created event "${event.title}"`,
        },
      });

      return event;
    });
  }

  async findAll(user: AuthenticatedUser, query: QueryEventDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.EventWhereInput = {
      ...this.buildAccessWhere(user),
      ...(query.category ? { category: query.category } : {}),
      ...(query.eventType ? { eventType: query.eventType } : {}),
      ...(query.priority ? { priority: query.priority } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(query.organizerId ? { organizerId: query.organizerId } : {}),
      ...(query.from || query.to
        ? {
            eventDate: {
              ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
              ...(query.to ? { lte: new Date(`${query.to}T00:00:00.000Z`) } : {}),
            },
          }
        : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { description: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.event.findMany({
        where,
        skip,
        take: limit,
        include: {
          organizer: { select: { id: true, firstName: true, lastName: true, email: true } },
          department: { select: { id: true, name: true } },
          project: { select: { id: true, name: true } },
          client: { select: { id: true, name: true } },
          participants: {
            include: {
              user: { select: { id: true, firstName: true, lastName: true, email: true } },
            },
          },
          attachments: true,
        },
        orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
      }),
      this.prisma.event.count({ where }),
    ]);

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const event = await this.prisma.event.findFirst({
      where: { id, ...this.buildAccessWhere(user) },
      include: {
        organizer: { select: { id: true, firstName: true, lastName: true, email: true } },
        department: true,
        project: true,
        client: true,
        participants: {
          include: {
            user: { select: { id: true, firstName: true, lastName: true, email: true } },
          },
        },
        reminders: true,
        attachments: true,
      },
    });
    if (!event) throw new NotFoundException('Event not found');
    return event;
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateEventDto) {
    const existing = await this.prisma.event.findFirst({
      where: { id, companyId: user.companyId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Event not found');

    if (
      !this.isAdmin(user) &&
      existing.createdBy !== user.id &&
      existing.organizerId !== user.id
    ) {
      throw new ForbiddenException('Not authorized to update this event');
    }

    const dateStr = dto.date ?? existing.eventDate.toISOString().split('T')[0];
    let startTime = existing.startTime;
    let endTime = existing.endTime;

    if (dto.date || dto.startTime) {
      const istStart = new Date(existing.startTime.getTime() + IST_OFFSET_MS);
      const startStr =
        dto.startTime ??
        `${String(istStart.getUTCHours()).padStart(2, '0')}:${String(istStart.getUTCMinutes()).padStart(2, '0')}`;
      startTime = this.toUtcFromIst(dateStr, startStr);
    }

    if (dto.date || dto.endTime) {
      const istEnd = new Date(existing.endTime.getTime() + IST_OFFSET_MS);
      const endStr =
        dto.endTime ??
        `${String(istEnd.getUTCHours()).padStart(2, '0')}:${String(istEnd.getUTCMinutes()).padStart(2, '0')}`;
      endTime = this.toUtcFromIst(dateStr, endStr);
    }

    if (endTime <= startTime) {
      throw new BadRequestException('End time must be after start time');
    }

    const effectiveVisibility = dto.visibility ?? existing.visibility;
    const effectiveDepartmentId =
      dto.departmentId !== undefined
        ? dto.departmentId?.trim() || null
        : existing.departmentId;

    if (effectiveVisibility === EventVisibility.DEPARTMENT && !effectiveDepartmentId) {
      throw new BadRequestException('Department is required when visibility is DEPARTMENT');
    }

    if (dto.departmentId !== undefined && effectiveDepartmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: effectiveDepartmentId, companyId: user.companyId },
      });
      if (!dept) throw new BadRequestException('Invalid departmentId');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.event.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.category !== undefined ? { category: dto.category } : {}),
          ...(dto.eventType !== undefined ? { eventType: dto.eventType } : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.date !== undefined ? { eventDate: new Date(`${dto.date}T00:00:00.000Z`) } : {}),
          startTime,
          endTime,
          ...(dto.organizerId !== undefined ? { organizerId: dto.organizerId } : {}),
          ...(dto.departmentId !== undefined ? { departmentId: effectiveDepartmentId } : {}),
          ...(dto.projectId !== undefined ? { projectId: dto.projectId } : {}),
          ...(dto.clientId !== undefined ? { clientId: dto.clientId } : {}),
          ...(dto.location !== undefined ? { location: dto.location } : {}),
          ...(dto.meetingLink !== undefined ? { meetingLink: dto.meetingLink } : {}),
          ...(dto.reminder !== undefined ? { reminder: dto.reminder } : {}),
          ...(dto.recurrence !== undefined ? { recurrence: dto.recurrence } : {}),
          ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
          ...(dto.calendarAudience !== undefined
            ? { calendarAudience: dto.calendarAudience }
            : {}),
        },
      });

      if (dto.participantIds !== undefined) {
        await tx.eventParticipant.deleteMany({ where: { eventId: id } });
        if (dto.participantIds.length > 0) {
          await tx.eventParticipant.createMany({
            data: Array.from(new Set(dto.participantIds)).map((userId) => ({
              eventId: id,
              userId,
            })),
            skipDuplicates: true,
          });
        }
      }

      await tx.eventActivityLog.create({
        data: {
          eventId: id,
          userId: user.id,
          action: 'UPDATED',
          description: `Updated event "${updated.title}"`,
        },
      });

      return updated;
    });
  }

  async remove(user: AuthenticatedUser, id: string) {
    const existing = await this.prisma.event.findFirst({
      where: { id, companyId: user.companyId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Event not found');

    if (
      !this.isAdmin(user) &&
      existing.createdBy !== user.id &&
      existing.organizerId !== user.id
    ) {
      throw new ForbiddenException('Not authorized to delete this event');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.event.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await tx.eventActivityLog.create({
        data: {
          eventId: id,
          userId: user.id,
          action: 'DELETED',
          description: `Deleted event "${existing.title}"`,
        },
      });
    });

    return { message: 'Event deleted successfully' };
  }

  async getOverviewStats(user: AuthenticatedUser) {
    const baseWhere = this.buildAccessWhere(user);
    const nowIst = new Date(Date.now() + IST_OFFSET_MS);
    const todayStr = nowIst.toISOString().split('T')[0];
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);

    const [
      totalEvents,
      todayEvents,
      upcomingMeetings,
      pendingTasks,
      projectDeadlines,
      overdueActivities,
    ] = await Promise.all([
      this.prisma.event.count({ where: baseWhere }),
      this.prisma.event.count({
        where: { ...baseWhere, eventDate: todayDate, status: { not: EventStatus.CANCELLED } },
      }),
      this.prisma.event.count({
        where: {
          ...baseWhere,
          category: EventCategory.MEETING,
          eventDate: { gte: todayDate },
          status: { not: EventStatus.CANCELLED },
        },
      }),
      this.prisma.event.count({
        where: {
          ...baseWhere,
          category: EventCategory.TASK,
          status: { in: [EventStatus.PENDING, EventStatus.IN_PROGRESS] },
        },
      }),
      this.prisma.event.count({
        where: {
          ...baseWhere,
          category: EventCategory.PROJECT,
          status: { not: EventStatus.COMPLETED },
        },
      }),
      this.prisma.event.count({
        where: {
          ...baseWhere,
          eventDate: { lt: todayDate },
          status: { notIn: [EventStatus.COMPLETED, EventStatus.CANCELLED] },
        },
      }),
    ]);

    return {
      totalEvents,
      todayEvents,
      upcomingMeetings,
      pendingTasks,
      projectDeadlines,
      upcomingBirthdays: 0,
      overdueActivities,
    };
  }

  async getTodayEvents(user: AuthenticatedUser) {
    const nowIst = new Date(Date.now() + IST_OFFSET_MS);
    const todayStr = nowIst.toISOString().split('T')[0];
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);

    return this.prisma.event.findMany({
      where: {
        ...this.buildAccessWhere(user),
        eventDate: todayDate,
        status: { not: EventStatus.CANCELLED },
      },
      include: {
        organizer: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { startTime: 'asc' },
    });
  }

  async getUpcomingEvents(user: AuthenticatedUser) {
    const nowIst = new Date(Date.now() + IST_OFFSET_MS);
    const todayStr = nowIst.toISOString().split('T')[0];
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);

    return this.prisma.event.findMany({
      where: {
        ...this.buildAccessWhere(user),
        eventDate: { gte: todayDate },
        status: { not: EventStatus.CANCELLED },
      },
      include: {
        organizer: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
      take: 10,
    });
  }

  async getImportantReminders(user: AuthenticatedUser) {
    return this.prisma.event.findMany({
      where: {
        ...this.buildAccessWhere(user),
        OR: [
          { category: EventCategory.REMINDER },
          { priority: EventPriority.URGENT },
        ],
        status: { not: EventStatus.CANCELLED },
      },
      orderBy: { startTime: 'asc' },
      take: 10,
    });
  }

  async getRecentActivity(user: AuthenticatedUser) {
    return this.prisma.eventActivityLog.findMany({
      where: {
        event: { companyId: user.companyId, deletedAt: null },
      },
      include: {
        user: { select: { id: true, firstName: true, lastName: true } },
        event: { select: { id: true, title: true, eventDate: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
  }

  async getMyEvents(user: AuthenticatedUser) {
    return this.prisma.event.findMany({
      where: {
        companyId: user.companyId,
        deletedAt: null,
        OR: [
          { organizerId: user.id },
          { createdBy: user.id },
          { participants: { some: { userId: user.id } } },
        ],
      },
      include: {
        organizer: { select: { id: true, firstName: true, lastName: true, email: true } },
        department: { select: { id: true, name: true } },
        project: { select: { id: true, name: true } },
        client: { select: { id: true, name: true } },
      },
      orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
    });
  }

  async getEventParticipants(user: AuthenticatedUser, id: string) {
    const event = await this.prisma.event.findFirst({
      where: { id, ...this.buildAccessWhere(user) },
      include: {
        participants: {
          include: {
            user: { select: { id: true, firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
    if (!event) throw new NotFoundException('Event not found');
    return event.participants;
  }

  async getFormOptions(companyId: string) {
    const [employees, departments, projects, clients] = await Promise.all([
      this.prisma.user.findMany({
        where: { companyId, isActive: true },
        select: { id: true, firstName: true, lastName: true, email: true },
        orderBy: { firstName: 'asc' },
      }),
      this.prisma.department.findMany({
        where: { companyId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.project.findMany({
        where: { companyId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.client.findMany({
        where: { companyId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    return {
      employees: employees.map((e) => ({
        id: e.id,
        name: `${e.firstName} ${e.lastName}`.trim(),
        email: e.email,
      })),
      departments,
      projects,
      clients,
      categories: Object.values(EventCategory),
      priorities: Object.values(EventPriority),
      statuses: Object.values(EventStatus),
    };
  }
}
