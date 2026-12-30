import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FollowUpStatus, FollowUpType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { convertEnquiryInTx } from '../enquiries/enquiry-conversion.helper';
import {
  CreateCommunicationDto,
  CreateFollowUpDto,
  FollowUpQueryDto,
  UpdateFollowUpDto,
} from './dto/follow-up.dto';

@Injectable()
export class FollowUpsService {
  constructor(private readonly prisma: PrismaService) { }

  private async validateRelations(
    companyId: string,
    clientId?: string | null,
    enquiryId?: string,
    projectId?: string,
    assignedEmployeeId?: string,
  ) {
    if (clientId) {
      const client = await this.prisma.client.findFirst({
        where: { id: clientId, companyId },
      });
      if (!client) {
        throw new BadRequestException('Client not found in your company');
      }
    }

    if (enquiryId) {
      const enquiry = await this.prisma.enquiry.findFirst({
        where: { id: enquiryId, companyId },
      });
      if (!enquiry) {
        throw new BadRequestException('Enquiry not found in your company');
      }
      if (clientId && enquiry.clientId && enquiry.clientId !== clientId) {
        throw new BadRequestException('Enquiry does not belong to the selected Client');
      }
    }

    if (projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: projectId, companyId },
      });
      if (!project) {
        throw new BadRequestException('Project not found in your company');
      }
      if (clientId && project.clientId && project.clientId !== clientId) {
        throw new BadRequestException('Project does not belong to the selected Client');
      }
    }

    if (assignedEmployeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: assignedEmployeeId, companyId, isActive: true },
      });
      if (!emp) {
        throw new BadRequestException('Assigned employee not found or inactive in your company');
      }
    }
  }

  async findAll(companyId: string, query: FollowUpQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.FollowUpWhereInput = {
      companyId,
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(query.enquiryId ? { enquiryId: query.enquiryId } : {}),
      ...(query.assignedEmployeeId
        ? { assignedEmployeeId: query.assignedEmployeeId }
        : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.followUp.findMany({
        where,
        skip,
        take: limit,
        include: {
          client: {
            select: {
              id: true,
              code: true,
              name: true,
              email: true,
              phone: true,
              relationshipManagerId: true,
              relationshipManager: { select: { id: true, firstName: true, lastName: true } },
            },
          },
          enquiry: {
            select: {
              id: true,
              code: true,
              subject: true,
              status: true,
              convertedProjectId: true,
              convertedProject: { select: { id: true, code: true, name: true } },
              assignedEmployee: { select: { id: true, userId: true, firstName: true, lastName: true } },
              prospectName: true,
              phone: true,
              client: { select: { id: true, name: true, phone: true } },
            },
          },
          project: { select: { id: true, code: true, name: true } },
          assignedEmployee: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { followUpDate: 'desc' }],
      }),
      this.prisma.followUp.count({ where }),
    ]);

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async getStats(companyId: string) {
    const todayIst = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const todayStart = new Date(`${todayIst}T00:00:00+05:30`);
    const tomorrowStart = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);

    const [total, pending, dueToday, overdue] = await Promise.all([
      this.prisma.followUp.count({ where: { companyId } }),
      this.prisma.followUp.count({
        where: { companyId, status: FollowUpStatus.PENDING },
      }),
      this.prisma.followUp.count({
        where: {
          companyId,
          status: FollowUpStatus.PENDING,
          followUpDate: { gte: todayStart, lt: tomorrowStart },
        },
      }),
      this.prisma.followUp.count({
        where: {
          companyId,
          status: FollowUpStatus.PENDING,
          followUpDate: { lt: todayStart },
        },
      }),
    ]);

    return { total, pending, dueToday, overdue };
  }

  async findUpcoming(companyId: string) {
    return this.prisma.followUp.findMany({
      where: {
        companyId,
        status: FollowUpStatus.PENDING,
        followUpDate: { gte: new Date() },
      },
      include: {
        client: { select: { id: true, name: true } },
        assignedEmployee: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
      orderBy: { followUpDate: 'asc' },
      take: 20,
    });
  }

  async findOverdue(companyId: string) {
    return this.prisma.followUp.findMany({
      where: {
        companyId,
        status: FollowUpStatus.PENDING,
        followUpDate: { lt: new Date() },
      },
      include: {
        client: { select: { id: true, name: true } },
        assignedEmployee: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
      orderBy: { followUpDate: 'asc' },
      take: 20,
    });
  }

  async findOne(companyId: string, id: string) {
    const item = await this.prisma.followUp.findFirst({
      where: { id, companyId },
      include: {
        client: {
          select: {
            id: true,
            code: true,
            name: true,
            email: true,
            phone: true,
            relationshipManagerId: true,
            relationshipManager: { select: { id: true, firstName: true, lastName: true } },
          },
        },
        enquiry: {
          select: {
            id: true,
            code: true,
            subject: true,
            status: true,
            convertedProjectId: true,
            convertedProject: { select: { id: true, code: true, name: true } },
            assignedEmployee: { select: { id: true, userId: true } },
            prospectName: true,
            phone: true,
            client: { select: { id: true, name: true, phone: true } },
          },
        },
        project: { select: { id: true, code: true, name: true } },
        assignedEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });
    if (!item) throw new NotFoundException('Follow-up not found');
    return item;
  }

  async create(
    companyId: string,
    userId: string,
    dto: CreateFollowUpDto,
    actor?: { id?: string; roleName?: string },
  ) {
    await this.validateRelations(
      companyId,
      dto.clientId,
      dto.enquiryId,
      dto.projectId,
      dto.assignedEmployeeId,
    );

    const statusMap: Record<string, 'NEW' | 'IN_PROGRESS' | 'CONVERTED' | 'LOST'> = {
      New: 'NEW',
      NEW: 'NEW',
      'In Progress': 'IN_PROGRESS',
      IN_PROGRESS: 'IN_PROGRESS',
      'Follow-up': 'IN_PROGRESS',
      'Follow-up Required': 'IN_PROGRESS',
      Converted: 'CONVERTED',
      CONVERTED: 'CONVERTED',
      Lost: 'LOST',
      LOST: 'LOST',
    };

    const isCancelled =
      dto.status === FollowUpStatus.CANCELLED ||
      dto.enquiryStatus === 'Cancelled';
    const trimmedCancelReason = dto.cancelReason?.trim() || '';
    if (isCancelled && !trimmedCancelReason) {
      throw new BadRequestException(
        'Cancel reason is required when status is Cancelled',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const enquiry = await tx.enquiry.findFirst({
        where: { id: dto.enquiryId, companyId },
      });
      if (!enquiry) {
        throw new NotFoundException('Enquiry not found for this company');
      }
      if (enquiry.status === 'CONVERTED' || enquiry.status === 'LOST') {
        throw new BadRequestException(
          `Cannot log follow-up for an enquiry that is already ${enquiry.status}`,
        );
      }

      const created = await tx.followUp.create({
        data: {
          companyId,
          clientId: (enquiry.clientId || dto.clientId || undefined) as string,
          enquiryId: enquiry.id,
          projectId: dto.projectId ?? null,
          assignedEmployeeId: dto.assignedEmployeeId ?? enquiry.assignedEmployeeId ?? null,
          followUpDate: dto.followUpDate ? new Date(dto.followUpDate) : new Date(),
          followUpType: dto.followUpType ?? FollowUpType.CALL,
          subject: dto.subject.trim(),
          notes: dto.notes ?? null,
          outcome: dto.outcome ?? null,
          cancelReason: isCancelled ? trimmedCancelReason : null,
          status: isCancelled ? FollowUpStatus.CANCELLED : FollowUpStatus.PENDING,
          createdBy: userId,
        },
        include: {
          client: {
            select: {
              id: true,
              name: true,
              phone: true,
              relationshipManagerId: true,
              relationshipManager: { select: { id: true, firstName: true, lastName: true } },
            },
          },
          enquiry: {
            select: {
              id: true,
              code: true,
              subject: true,
              status: true,
              convertedProjectId: true,
              convertedProject: { select: { id: true, code: true, name: true } },
              assignedEmployee: { select: { id: true, userId: true, firstName: true, lastName: true } },
              prospectName: true,
              phone: true,
              client: { select: { id: true, name: true, phone: true } },
            },
          },
          assignedEmployee: {
            select: { id: true, firstName: true, lastName: true },
          },
        },
      });

      if (dto.enquiryStatus && statusMap[dto.enquiryStatus]) {
        const mappedStatus = statusMap[dto.enquiryStatus];
        if (mappedStatus === 'CONVERTED') {
          await convertEnquiryInTx(tx, companyId, enquiry.id, {
            managerId: dto.projectManagerId,
            actor,
          });
        } else {
          await tx.enquiry.update({
            where: { id: enquiry.id },
            data: {
              status: mappedStatus,
              ...(dto.followUpDate && !isCancelled
                ? { followUpDate: new Date(dto.followUpDate) }
                : {}),
            },
          });
        }
      } else if (dto.followUpDate && !isCancelled) {
        await tx.enquiry.update({
          where: { id: enquiry.id },
          data: { followUpDate: new Date(dto.followUpDate) },
        });
      }

      return created;
    });
  }

  async update(
    companyId: string,
    id: string,
    dto: UpdateFollowUpDto,
    actor?: { id?: string; roleName?: string },
  ) {
    const existing = await this.findOne(companyId, id);
    let nextClientId: string | null = existing.clientId;
    if (dto.enquiryId && dto.enquiryId !== existing.enquiryId) {
      const enquiry = await this.prisma.enquiry.findFirst({
        where: { id: dto.enquiryId, companyId },
        select: { id: true, clientId: true },
      });
      if (!enquiry) {
        throw new BadRequestException('Enquiry not found in this company');
      }
      nextClientId = enquiry.clientId ?? null;
    }

    await this.validateRelations(
      companyId,
      nextClientId,
      dto.enquiryId,
      dto.projectId,
      dto.assignedEmployeeId,
    );

    const isCancelled =
      dto.status === FollowUpStatus.CANCELLED ||
      dto.enquiryStatus === 'Cancelled';
    const trimmedCancelReason = dto.cancelReason?.trim() || '';
    if (isCancelled && !trimmedCancelReason) {
      throw new BadRequestException(
        'Cancel reason is required when status is Cancelled',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const targetEnquiryId = dto.enquiryId ?? existing.enquiryId;

      const nextFollowUpStatus = isCancelled
        ? FollowUpStatus.CANCELLED
        : dto.enquiryStatus === 'Converted'
          ? 'COMPLETED'
          : dto.enquiryStatus === 'Lost'
            ? 'CANCELLED'
            : dto.status;

      const updated = await tx.followUp.update({
        where: { id },
        data: ({
          ...(dto.enquiryId !== undefined ? { enquiryId: dto.enquiryId, clientId: nextClientId } : {}),
          ...(dto.projectId !== undefined ? { projectId: dto.projectId } : {}),
          ...(dto.assignedEmployeeId !== undefined
            ? { assignedEmployeeId: dto.assignedEmployeeId }
            : {}),
          ...(dto.followUpDate !== undefined
            ? { followUpDate: new Date(dto.followUpDate) }
            : {}),
          ...(dto.followUpType !== undefined ? { followUpType: dto.followUpType } : {}),
          ...(dto.subject !== undefined ? { subject: dto.subject.trim() } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(nextFollowUpStatus !== undefined ? { status: nextFollowUpStatus } : {}),
          ...(isCancelled
            ? { cancelReason: trimmedCancelReason }
            : nextFollowUpStatus && nextFollowUpStatus !== 'CANCELLED'
              ? { cancelReason: null }
              : {}),
          ...(dto.outcome !== undefined ? { outcome: dto.outcome } : {}),
        }) as any,
      });

      if (targetEnquiryId && dto.followUpDate !== undefined && !isCancelled) {
        await tx.enquiry.updateMany({
          where: { id: targetEnquiryId, companyId },
          data: { followUpDate: new Date(dto.followUpDate) },
        });
      }

      if (targetEnquiryId && dto.enquiryStatus) {
        const statusMap: Record<string, 'NEW' | 'IN_PROGRESS' | 'FOLLOW_UP' | 'CONVERTED' | 'LOST'> = {
          New: 'NEW',
          'In Progress': 'IN_PROGRESS',
          'Follow-up': 'FOLLOW_UP',
          Converted: 'CONVERTED',
          Lost: 'LOST',
        };
        const targetEnqStatus = statusMap[dto.enquiryStatus];
        if (targetEnqStatus) {
          const currentEnq = await tx.enquiry.findFirst({
            where: { id: targetEnquiryId, companyId },
            select: { id: true, status: true },
          });
          if (currentEnq?.status === 'CONVERTED' && targetEnqStatus !== 'CONVERTED') {
            throw new BadRequestException(
              'Cannot change status of an already converted enquiry',
            );
          }
          if (targetEnqStatus === 'CONVERTED') {
            await convertEnquiryInTx(tx, companyId, targetEnquiryId, {
              managerId: dto.projectManagerId,
              actor,
            });
          } else {
            await tx.enquiry.updateMany({
              where: { id: targetEnquiryId, companyId },
              data: { status: targetEnqStatus },
            });
          }
        }
      }

      return updated;
    });
  }

  async assignEmployee(companyId: string, id: string, assignedEmployeeId: string) {
    const existing = await this.findOne(companyId, id);
    await this.validateRelations(
      companyId,
      existing.clientId,
      undefined,
      undefined,
      assignedEmployeeId,
    );
    return this.prisma.followUp.update({
      where: { id },
      data: { assignedEmployeeId },
    });
  }

  async complete(companyId: string, id: string) {
    await this.findOne(companyId, id);
    return this.prisma.followUp.update({
      where: { id },
      data: { status: FollowUpStatus.COMPLETED },
    });
  }

  async cancel(companyId: string, id: string, cancelReason: string) {
    await this.findOne(companyId, id);
    return this.prisma.followUp.update({
      where: { id },
      data: {
        status: FollowUpStatus.CANCELLED,
        cancelReason: cancelReason.trim(),
      },
    });
  }

  async createCommunication(
    companyId: string,
    userId: string,
    dto: CreateCommunicationDto,
  ) {
    await this.validateRelations(
      companyId,
      dto.clientId,
      dto.enquiryId,
      dto.projectId,
    );

    return this.prisma.communication.create({
      data: {
        companyId,
        clientId: dto.clientId,
        enquiryId: dto.enquiryId ?? null,
        projectId: dto.projectId ?? null,
        communicationType: dto.communicationType ?? FollowUpType.CALL,
        subject: dto.subject.trim(),
        description: dto.description ?? null,
        communicationDate: dto.communicationDate
          ? new Date(dto.communicationDate)
          : new Date(),
        createdBy: userId,
      },
    });
  }

  async getCommunicationsByClient(companyId: string, clientId: string) {
    const client = await this.prisma.client.findFirst({
      where: { id: clientId, companyId },
    });
    if (!client) throw new NotFoundException('Client not found');

    return this.prisma.communication.findMany({
      where: { companyId, clientId },
      orderBy: { communicationDate: 'desc' },
    });
  }

  async getCommunicationsByEnquiry(companyId: string, enquiryId: string) {
    const enquiry = await this.prisma.enquiry.findFirst({
      where: { id: enquiryId, companyId },
    });
    if (!enquiry) throw new NotFoundException('Enquiry not found');

    return this.prisma.communication.findMany({
      where: { companyId, enquiryId },
      orderBy: { communicationDate: 'desc' },
    });
  }

  async getCommunicationsByProject(companyId: string, projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, companyId },
    });
    if (!project) throw new NotFoundException('Project not found');

    return this.prisma.communication.findMany({
      where: { companyId, projectId },
      orderBy: { communicationDate: 'desc' },
    });
  }

  async getCommunicationById(companyId: string, id: string) {
    const comm = await this.prisma.communication.findFirst({
      where: { id, companyId },
    });
    if (!comm) throw new NotFoundException('Communication record not found');
    return comm;
  }
}
