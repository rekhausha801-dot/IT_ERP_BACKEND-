import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateProjectDto,
  ProjectQueryDto,
  UpdateProjectDto,
} from './dto/project.dto';

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  private stripNulls<T>(value: T): T {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) {
      return value.map((item) => this.stripNulls(item)) as unknown as T;
    }
    if (
      typeof value === 'object' &&
      !(value instanceof Date) &&
      !Prisma.Decimal.isDecimal(value)
    ) {
      const cleaned: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
        if (val !== null) {
          cleaned[key] = this.stripNulls(val);
        }
      }
      return cleaned as T;
    }
    return value;
  }

  private async validateClientAndManager(
    companyId: string,
    clientId?: string,
    managerId?: string,
    teamLeaderId?: string | null,
    memberIds?: string[],
  ) {
    if (clientId) {
      const client = await this.prisma.client.findFirst({
        where: { id: clientId, companyId },
      });
      if (!client) {
        throw new BadRequestException('Client not found in your company');
      }
    }

    if (managerId) {
      const [user, emp] = await Promise.all([
        this.prisma.user.findFirst({
          where: { id: managerId, companyId, isActive: true },
        }),
        this.prisma.employee.findFirst({
          where: { userId: managerId, companyId, isActive: true },
        }),
      ]);
      if (!user || !emp) {
        throw new BadRequestException(
          'Project manager must be an active employee with a linked user in your company',
        );
      }
    }

    if (teamLeaderId) {
      const leader = await this.prisma.employee.findFirst({
        where: { id: teamLeaderId, companyId, isActive: true },
      });
      if (!leader) {
        throw new BadRequestException(
          'Team leader must be an active employee in your company',
        );
      }
    }

    if (memberIds?.length) {
      const uniqueIds = Array.from(new Set(memberIds));
      const count = await this.prisma.employee.count({
        where: { id: { in: uniqueIds }, companyId, isActive: true },
      });
      if (count !== uniqueIds.length) {
        throw new BadRequestException(
          'All team members must be active employees in your company',
        );
      }
    }
  }

  async findAll(companyId: string, query: ProjectQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const where: Prisma.ProjectWhereInput = {
      companyId,
      sourceEnquiry: {
        is: {
          companyId,
          status: 'CONVERTED',
        },
      },
      ...(query.status && query.status !== 'ALL' ? { status: query.status } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { code: { contains: query.search, mode: 'insensitive' } },
              { client: { name: { contains: query.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.project.findMany({
        where,
        skip,
        take: limit,
        include: {
          client: { select: { id: true, code: true, name: true } },
          manager: { select: { id: true, firstName: true, lastName: true, email: true } },
          teamLeader: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          projectMembers: {
            include: {
              employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
            },
          },
          sourceEnquiry: { select: { id: true, code: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.project.count({ where }),
    ]);

    return {
      items: items.map((item) => this.stripNulls(item)),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(companyId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, companyId },
      include: {
        client: { select: { id: true, code: true, name: true, email: true, phone: true } },
        manager: { select: { id: true, firstName: true, lastName: true, email: true } },
        teamLeader: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        projectMembers: {
          include: {
            employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          },
        },
        sourceEnquiry: { select: { id: true, code: true, subject: true } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    return this.stripNulls(project);
  }

  async getMembers(companyId: string, projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, companyId },
      select: {
        id: true,
        teamLeader: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            isActive: true,
          },
        },
        projectMembers: {
          where: { companyId },
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                firstName: true,
                lastName: true,
                isActive: true,
              },
            },
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const memberMap = new Map<string, { id: string; name: string }>();
    const addEmployee = (emp?: {
      id: string;
      employeeCode?: string | null;
      firstName: string;
      lastName: string;
      isActive: boolean;
    } | null) => {
      if (!emp || !emp.isActive || memberMap.has(emp.id)) return;
      const name = `${emp.firstName} ${emp.lastName}`.trim() || emp.employeeCode || 'Employee';
      memberMap.set(emp.id, { id: emp.id, name });
    };

    if (project.teamLeader) {
      addEmployee(project.teamLeader);
    }
    for (const pm of project.projectMembers) {
      addEmployee(pm.employee);
    }

    return Array.from(memberMap.values());
  }

  async create(companyId: string, dto: CreateProjectDto) {
    await this.validateClientAndManager(
      companyId,
      dto.clientId,
      dto.managerId,
      dto.teamLeaderId,
      dto.memberIds,
    );

    if (dto.enquiryId) {
      const enquiry = await this.prisma.enquiry.findFirst({
        where: { id: dto.enquiryId, companyId },
      });
      if (!enquiry) {
        throw new BadRequestException('Enquiry not found in your company');
      }
      if (enquiry.convertedProjectId) {
        throw new ConflictException('Enquiry is already registered as a Project');
      }
      const latestFollowUp = await this.prisma.followUp.findFirst({
        where: { companyId, enquiryId: dto.enquiryId },
        orderBy: { createdAt: 'desc' },
        select: { outcome: true },
      });
      if (!latestFollowUp || latestFollowUp.outcome !== 'Approved') {
        throw new BadRequestException(
          'Enquiry is not eligible for registration: latest follow-up outcome must be Approved',
        );
      }
    }

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtext(${companyId}))
          `;

          const lastProject = await tx.project.findFirst({
            where: { companyId, code: { startsWith: 'PRJ-' } },
            orderBy: { code: 'desc' },
            select: { code: true },
          });

          const lastNum = lastProject?.code
            ? parseInt(lastProject.code.replace('PRJ-', ''), 10) || 0
            : 0;
          const nextCode = `PRJ-${String(lastNum + 1).padStart(4, '0')}`;

          const project = await tx.project.create({
            data: {
              companyId,
              code: nextCode,
              clientId: dto.clientId,
              managerId: dto.managerId ?? null,
              teamLeaderId: dto.teamLeaderId ?? null,
              assignedTeam: dto.assignedTeam ?? null,
              name: dto.name.trim(),
              projectType: dto.projectType ?? null,
              category: dto.category ?? null,
              description: dto.description ?? null,
              status: dto.status ?? 'Active',
              priority: dto.priority ?? 'Medium',
              projectValue: dto.projectValue ?? null,
              advanceAmount: dto.advanceAmount ?? null,
              paymentStatus: dto.paymentStatus ?? 'Pending',
              paymentTerms: dto.paymentTerms ?? 'Net 30',
              paymentNotes: dto.paymentNotes ?? null,
              objectives: dto.objectives ?? null,
              scope: dto.scope ?? null,
              techStack: dto.techStack ?? [],
              requiredSkills: dto.requiredSkills ?? [],
              deliverables: dto.deliverables ?? [],
              startDate: dto.startDate ? new Date(`${dto.startDate}T00:00:00.000Z`) : null,
              deadline: dto.deadline ? new Date(`${dto.deadline}T00:00:00.000Z`) : null,
              isActive: (dto.status ?? 'Active') !== 'Archived',
              ...(dto.memberIds?.length
                ? {
                    projectMembers: {
                      createMany: {
                        data: Array.from(new Set(dto.memberIds)).map((employeeId) => ({
                          companyId,
                          employeeId,
                        })),
                        skipDuplicates: true,
                      },
                    },
                  }
                : {}),
            },
            include: {
              client: { select: { id: true, code: true, name: true } },
              manager: { select: { id: true, firstName: true, lastName: true } },
              teamLeader: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
              projectMembers: {
                include: {
                  employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
                },
              },
            },
          });

          if (dto.enquiryId) {
            await tx.enquiry.update({
              where: { id: dto.enquiryId },
              data: {
                status: 'CONVERTED',
                convertedProjectId: project.id,
              },
            });
          }

          return this.stripNulls(project);
        });
      } catch (error) {
        const isCodeConflict =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002';
        if (isCodeConflict && attempt < maxAttempts) {
          continue;
        }
        if (isCodeConflict) {
          throw new ConflictException('Unable to generate unique project code');
        }
        throw error;
      }
    }
  }

  async update(companyId: string, id: string, dto: UpdateProjectDto) {
    await this.findOne(companyId, id);
    await this.validateClientAndManager(
      companyId,
      dto.clientId,
      dto.managerId,
      dto.teamLeaderId,
      dto.memberIds,
    );

    const uniqueMemberIds =
      dto.memberIds !== undefined ? Array.from(new Set(dto.memberIds)) : undefined;

    return this.prisma.$transaction(async (tx) => {
      if (uniqueMemberIds !== undefined) {
        await tx.projectMember.deleteMany({ where: { projectId: id } });
        if (uniqueMemberIds.length > 0) {
          await tx.projectMember.createMany({
            data: uniqueMemberIds.map((employeeId) => ({ companyId, projectId: id, employeeId })),
            skipDuplicates: true,
          });
        }
      }

      const updated = await tx.project.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.projectType !== undefined ? { projectType: dto.projectType } : {}),
          ...(dto.category !== undefined ? { category: dto.category } : {}),
          ...(dto.clientId !== undefined ? { clientId: dto.clientId } : {}),
          ...(dto.managerId !== undefined ? { managerId: dto.managerId || null } : {}),
          ...(dto.teamLeaderId !== undefined ? { teamLeaderId: dto.teamLeaderId || null } : {}),
          ...(dto.assignedTeam !== undefined ? { assignedTeam: dto.assignedTeam || null } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.status !== undefined
            ? { status: dto.status, isActive: dto.status !== 'Archived' }
            : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.projectValue !== undefined ? { projectValue: dto.projectValue } : {}),
          ...(dto.advanceAmount !== undefined ? { advanceAmount: dto.advanceAmount } : {}),
          ...(dto.paymentStatus !== undefined ? { paymentStatus: dto.paymentStatus } : {}),
          ...(dto.paymentTerms !== undefined ? { paymentTerms: dto.paymentTerms } : {}),
          ...(dto.paymentNotes !== undefined ? { paymentNotes: dto.paymentNotes } : {}),
          ...(dto.objectives !== undefined ? { objectives: dto.objectives } : {}),
          ...(dto.scope !== undefined ? { scope: dto.scope } : {}),
          ...(dto.techStack !== undefined ? { techStack: dto.techStack } : {}),
          ...(dto.requiredSkills !== undefined ? { requiredSkills: dto.requiredSkills } : {}),
          ...(dto.deliverables !== undefined ? { deliverables: dto.deliverables } : {}),
          ...(dto.startDate !== undefined
            ? { startDate: dto.startDate ? new Date(`${dto.startDate}T00:00:00.000Z`) : null }
            : {}),
          ...(dto.deadline !== undefined
            ? { deadline: dto.deadline ? new Date(`${dto.deadline}T00:00:00.000Z`) : null }
            : {}),
        },
        include: {
          client: { select: { id: true, code: true, name: true } },
          manager: { select: { id: true, firstName: true, lastName: true } },
          teamLeader: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          projectMembers: {
            include: {
              employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
            },
          },
        },
      });

      return this.stripNulls(updated);
    });
  }

  async updateStatus(companyId: string, id: string, status: string) {
    await this.findOne(companyId, id);
    return this.prisma.project.update({
      where: { id },
      data: { status, isActive: status !== 'Archived' },
    });
  }

  async archive(companyId: string, id: string) {
    await this.findOne(companyId, id);
    return this.prisma.$transaction((tx) =>
      tx.project.update({
        where: { id },
        data: { isActive: false, status: 'Archived' },
      }),
    );
  }

  async restore(companyId: string, id: string) {
    await this.findOne(companyId, id);
    return this.prisma.$transaction((tx) =>
      tx.project.update({
        where: { id },
        data: { isActive: true, status: 'Active' },
      }),
    );
  }
}
