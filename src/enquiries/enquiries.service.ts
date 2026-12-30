import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EnquiryStatus, FollowUpType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { convertEnquiryInTx } from './enquiry-conversion.helper';
import {
  CreateEnquiryDto,
  EnquiryQueryDto,
  UpdateEnquiryDto,
} from './dto/enquiry.dto';

@Injectable()
export class EnquiriesService {

























  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
  ) {}

  async findAll(companyId: string, query: EnquiryQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.EnquiryWhereInput = {
      companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
          OR: [
            { prospectName: { contains: query.search, mode: 'insensitive' } },
            { subject: { contains: query.search, mode: 'insensitive' } },
            { code: { contains: query.search, mode: 'insensitive' } },
            { email: { contains: query.search, mode: 'insensitive' } },
          ],
        }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.enquiry.findMany({
        where,
        skip,
        take: limit,
        include: {
          client: {
            select: {
              id: true,
              code: true,
              name: true,
              phone: true,
              relationshipManagerId: true,
              relationshipManager: { select: { id: true, firstName: true, lastName: true } },
            },
          },
          assignedEmployee: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          convertedProject: { select: { id: true, code: true, name: true, status: true } },
          followUps: {
            where: { status: 'PENDING' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, followUpDate: true, status: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.enquiry.count({ where }),
    ]);

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async getStats(companyId: string) {
    const [total, newCount, inProgress, converted] = await Promise.all([
      this.prisma.enquiry.count({ where: { companyId } }),
      this.prisma.enquiry.count({ where: { companyId, status: EnquiryStatus.NEW } }),
      this.prisma.enquiry.count({ where: { companyId, status: EnquiryStatus.IN_PROGRESS } }),
      this.prisma.enquiry.count({ where: { companyId, status: EnquiryStatus.CONVERTED } }),
    ]);

    return { total, newCount, inProgress, converted };
  }

  async findOne(companyId: string, id: string) {
    const enquiry = await this.prisma.enquiry.findFirst({
      where: {
        companyId,
        OR: [{ id }, { code: id }],
      },
      include: {
        client: {
          select: {
            id: true,
            code: true,
            name: true,
            phone: true,
            relationshipManagerId: true,
            relationshipManager: { select: { id: true, firstName: true, lastName: true } },
          },
        },
        assignedEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
        convertedProject: { select: { id: true, code: true, name: true, status: true } },
      },
    });
    if (!enquiry) throw new NotFoundException('Enquiry not found');
    return enquiry;
  }

  async create(
    companyId: string,
    dto: CreateEnquiryDto,
    actor?: { id?: string; roleName?: string },
  ) {
    if (dto.clientId) {
      const client = await this.prisma.client.findFirst({
        where: { id: dto.clientId, companyId },
      });
      if (!client) throw new BadRequestException('Invalid clientId for your company');
    }

    if (dto.assignedEmployeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: dto.assignedEmployeeId, companyId, isActive: true },
      });
      if (!emp) {
        throw new BadRequestException('Assigned employee not found or inactive in your company');
      }
    }

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtext(${companyId}))
          `;

          const lastEnquiry = await tx.enquiry.findFirst({
            where: { companyId, code: { startsWith: 'ENQ-' } },
            orderBy: { code: 'desc' },
            select: { code: true },
          });

          const lastNum = lastEnquiry?.code
            ? parseInt(lastEnquiry.code.replace('ENQ-', ''), 10) || 0
            : 0;
          const nextCode = `ENQ-${String(lastNum + 1).padStart(4, '0')}`;

          const created = await tx.enquiry.create({
            data: {
              companyId,
              code: nextCode,
              clientId: dto.clientId ?? null,
              prospectName: dto.prospectName.trim(),
              email: dto.email,
              phone: dto.phone,
              subject: dto.subject.trim(),
              requirements: dto.requirements,
              source: dto.source,
              assignedEmployeeId: dto.assignedEmployeeId ?? null,
              followUpDate: (() => {
                if (!dto.followUpDate) return null;
                const d = new Date(dto.followUpDate);
                return Number.isNaN(d.getTime()) ? null : d;
              })(),
              status: EnquiryStatus.NEW,
            },
            include: {
              client: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  phone: true,
                  relationshipManagerId: true,
                  relationshipManager: { select: { id: true, firstName: true, lastName: true } },
                },
              },
              assignedEmployee: {
                select: { id: true, employeeCode: true, firstName: true, lastName: true },
              },
            },
          });

          if (created.followUpDate && actor?.id) {
            await tx.followUp.create({
              data: {
                companyId,
                clientId: (created.clientId ?? undefined) as string,
                enquiryId: created.id,
                assignedEmployeeId: created.assignedEmployeeId ?? null,
                followUpDate: created.followUpDate,
                followUpType: FollowUpType.CALL,
                subject: created.subject,
                notes: null,
                status: 'PENDING',
                createdBy: actor.id,
              },
            });
          }

          return created;
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002' &&
          attempt < maxAttempts
        ) {
          continue;
        }
        throw error;
      }
    }
  }

  async update(
    companyId: string,
    id: string,
    dto: UpdateEnquiryDto,
    actor?: { id?: string; roleName?: string },
  ) {
    const existing = await this.findOne(companyId, id);

    if (
      existing.clientId &&
      dto.clientId !== undefined &&
      dto.clientId !== existing.clientId
    ) {
      throw new BadRequestException(
        'Cannot change the client of an enquiry that already has a client',
      );
    }

    if (dto.clientId && !existing.clientId) {
      const client = await this.prisma.client.findFirst({
        where: { id: dto.clientId, companyId },
      });
      if (!client) throw new BadRequestException('Invalid clientId for your company');
    }

    if (dto.assignedEmployeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: dto.assignedEmployeeId, companyId, isActive: true },
      });
      if (!emp) {
        throw new BadRequestException('Assigned employee not found or inactive in your company');
      }
    }

    const updateData = {
      ...(!existing.clientId && dto.clientId !== undefined
        ? { clientId: dto.clientId || null }
        : {}),
      ...(dto.prospectName !== undefined ? { prospectName: dto.prospectName.trim() } : {}),
      ...(dto.email !== undefined ? { email: dto.email } : {}),
      ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
      ...(dto.subject !== undefined ? { subject: dto.subject.trim() } : {}),
      ...(dto.requirements !== undefined ? { requirements: dto.requirements } : {}),
      ...(dto.source !== undefined ? { source: dto.source } : {}),
      ...(dto.assignedEmployeeId !== undefined
        ? { assignedEmployeeId: dto.assignedEmployeeId || null }
        : {}),
      ...(dto.followUpDate !== undefined
        ? {
          followUpDate: (() => {
            if (!dto.followUpDate) return null;
            const d = new Date(dto.followUpDate);
            return Number.isNaN(d.getTime()) ? null : d;
          })(),
        }
        : {}),
      ...(dto.status !== undefined && dto.status !== EnquiryStatus.CONVERTED
        ? { status: dto.status }
        : {}),
    };

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.enquiry.update({
        where: { id: existing.id },
        data: updateData,
        include: {
          client: {
            select: {
              id: true,
              code: true,
              name: true,
              relationshipManagerId: true,
              relationshipManager: { select: { id: true, firstName: true, lastName: true } },
            },
          },
          assignedEmployee: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          convertedProject: { select: { id: true, code: true, name: true, status: true } },
          followUps: {
            where: { status: 'PENDING' },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, followUpDate: true, status: true },
          },
        },
      });

      if (dto.status === EnquiryStatus.CONVERTED) {
        await convertEnquiryInTx(tx, companyId, existing.id, {
          managerId: dto.projectManagerId,
          actor,
        });
        return tx.enquiry.findFirst({
          where: { id: existing.id, companyId },
          include: {
            client: {
              select: {
                id: true,
                code: true,
                name: true,
                relationshipManagerId: true,
                relationshipManager: { select: { id: true, firstName: true, lastName: true } },
              },
            },
            assignedEmployee: {
              select: { id: true, employeeCode: true, firstName: true, lastName: true },
            },
            convertedProject: { select: { id: true, code: true, name: true, status: true } },
          },
        });
      }

      if (!existing.clientId && updated.clientId) {
        await tx.followUp.updateMany({
          where: {
            companyId,
            enquiryId: updated.id,
          },
          data: {
            clientId: updated.clientId,
          },
        });
      }

      if (
        updated.followUpDate &&
        updated.status !== EnquiryStatus.CONVERTED &&
        updated.status !== EnquiryStatus.LOST
      ) {
        const existingPending = await tx.followUp.findFirst({
          where: {
            companyId,
            enquiryId: updated.id,
            status: 'PENDING',
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        if (existingPending) {
          await tx.followUp.update({
            where: { id: existingPending.id },
            data: {
              followUpDate: updated.followUpDate,
              assignedEmployeeId: updated.assignedEmployeeId ?? null,
              subject: updated.subject,
              ...(updated.clientId ? { clientId: updated.clientId } : {}),
            },
          });
        } else if (actor?.id) {
          await tx.followUp.create({
            data: {
              companyId,
              clientId: (updated.clientId ?? undefined) as string,
              enquiryId: updated.id,
              assignedEmployeeId: updated.assignedEmployeeId ?? null,
              followUpDate: updated.followUpDate,
              followUpType: FollowUpType.CALL,
              subject: updated.subject,
              notes: null,
              status: 'PENDING',
              createdBy: actor.id,
            },
          });
        }
      }

      return updated;
    });
  }

  async updateStatus(
    companyId: string,
    id: string,
    status: EnquiryStatus,
    actor?: { id?: string; roleName?: string },
    projectManagerId?: string,
  ) {
    const existing = await this.findOne(companyId, id);
    if (status === EnquiryStatus.FOLLOW_UP && existing.status !== EnquiryStatus.FOLLOW_UP) {
      const clientId = existing.clientId ?? null;
      return this.prisma.$transaction(async (tx) => {
        const updated = await tx.enquiry.update({
          where: { id: existing.id },
          data: { status },
        });
        if (actor?.id) {
          const existingPending = await tx.followUp.findFirst({
            where: {
              companyId,
              enquiryId: existing.id,
              status: 'PENDING',
            },
            select: { id: true },
          });
          if (!existingPending) {
            await tx.followUp.create({
              data: {
                companyId,
                clientId: (clientId ?? undefined) as string,
                enquiryId: existing.id,
                followUpDate: existing.followUpDate ?? new Date(),
                followUpType: 'CALL',
                subject: existing.requirements?.trim() || existing.subject,
                notes: null,
                status: 'PENDING',
                createdBy: actor.id,
              },
            });
          }
        }
        return updated;
      });
    }
    if (status === EnquiryStatus.CONVERTED) {
      return this.prisma.$transaction(async (tx) => {
        await convertEnquiryInTx(tx, companyId, existing.id, {
          managerId: projectManagerId,
          actor,
        });
        return tx.enquiry.findFirst({ where: { id: existing.id, companyId } });
      });
    }
    return this.prisma.enquiry.update({
      where: { id: existing.id },
      data: { status },
    });
  }

  async assignEmployee(
    companyId: string,
    id: string,
    assignedEmployeeId: string,
  ) {
    await this.findOne(companyId, id);
    const emp = await this.prisma.employee.findFirst({
      where: { id: assignedEmployeeId, companyId, isActive: true },
    });
    if (!emp) {
      throw new BadRequestException('Assigned employee not found or inactive in your company');
    }
    return this.prisma.enquiry.update({
      where: { id },
      data: { assignedEmployeeId },
      include: {
        assignedEmployee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
        },
      },
    });
  }

  async convertToProject(
    companyId: string,
    id: string,
    actor?: { id?: string; roleName?: string },
    projectManagerId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { project, alreadyConverted } = await convertEnquiryInTx(
        tx,
        companyId,
        id,
        {
          managerId: projectManagerId,
          actor,
        },
      );

      const enquiry = await tx.enquiry.findFirst({
        where: { id, companyId },
        include: {
          client: {
            select: {
              id: true,
              code: true,
              name: true,
              phone: true,
              relationshipManagerId: true,
              relationshipManager: { select: { id: true, firstName: true, lastName: true } },
            },
          },
          assignedEmployee: {
            select: { id: true, employeeCode: true, firstName: true, lastName: true },
          },
          convertedProject: true,
        },
      });

      return {
        alreadyConverted,
        project,
        enquiry,
      };
    });
  }
}
