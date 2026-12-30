import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CreateProjectDto,
  ProjectQueryDto,
  UpdateProjectDto,
} from './dto/project.dto';

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) { }

  private async notifyProjectManagerAssigned(
    companyId: string,
    managerId: string,
    project: { code?: string | null; name: string },
  ) {
    try {
      const projectLabel = project.code ? `${project.code} - ${project.name}` : project.name;
      await this.notificationsService.createForUser({
        companyId,
        userId: managerId,
        type: 'PROJECT_ASSIGNED',
        title: 'New Project Assigned',
        message: `You have been assigned as Project Manager for ${projectLabel}.`,
        link: '/app/projects/tracking',
      });
    } catch (error) {
      this.logger.error(
        `Failed to create PROJECT_ASSIGNED notification for manager ${managerId}`,
        error,
      );
    }
  }

  private async validateClientAndManager(
    companyId: string,
    clientId?: string,
    managerId?: string,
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
      const user = await this.prisma.user.findFirst({
        where: { id: managerId, companyId, isActive: true },
        select: { id: true },
      });
      if (!user) {
        throw new BadRequestException(
          'Project manager must be an active user in your company',
        );
      }
    }
  }

  async getManagers(companyId: string): Promise<Array<{ id: string; name: string }>> {
    const users = await this.prisma.user.findMany({
      where: {
        companyId,
        isActive: true,
        role: {
          name: {
            in: ['PROJECT_MANAGER', 'Project Manager', 'project_manager'],
            mode: 'insensitive',
          },
        },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });

    return users.map((u) => ({
      id: u.id,
      name: `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email,
    }));
  }

  private readonly projectMembersInclude = {
    select: {
      employeeId: true,
      employee: {
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
        },
      },
    },
  };

  private async validateMemberIds(companyId: string, memberIds?: string[]): Promise<string[]> {
    const uniqueIds = Array.from(new Set((memberIds || []).filter(Boolean)));
    if (uniqueIds.length === 0) return [];
    const found = await this.prisma.employee.findMany({
      where: { id: { in: uniqueIds }, companyId },
      select: { id: true },
    });
    if (found.length !== uniqueIds.length) {
      throw new BadRequestException('One or more selected team members do not belong to your company');
    }
    return uniqueIds;
  }

  async findAll(
    companyId: string,
    query: ProjectQueryDto,
    user?: { id?: string; roleName?: string },
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;
    const roleNorm = (user?.roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
    const isPm = roleNorm === 'PROJECT_MANAGER';

    const visibilityFilter: Prisma.ProjectWhereInput = {
      OR: [
        { sourceEnquiry: null },
        {
          sourceEnquiry: {
            is: {
              companyId,
              status: 'CONVERTED',
            },
          },
        },
      ],
    };

    const where: Prisma.ProjectWhereInput = {
      companyId,
      ...(isPm && user?.id ? { managerId: user.id } : {}),
      AND: [
        visibilityFilter,
        ...(query.search
          ? [
              {
                OR: [
                  { name: { contains: query.search, mode: 'insensitive' as const } },
                  { code: { contains: query.search, mode: 'insensitive' as const } },
                  { client: { name: { contains: query.search, mode: 'insensitive' as const } } },
                ],
              },
            ]
          : []),
      ],
      ...(query.status && query.status !== 'ALL' ? { status: query.status } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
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
          sourceEnquiry: { select: { id: true, code: true } },
          projectMembers: this.projectMembersInclude,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.project.count({ where }),
    ]);

    return {
      items,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async getStats(
    companyId: string,
    user?: { id?: string; roleName?: string },
  ) {
    const roleNorm = (user?.roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
    const isPm = roleNorm === 'PROJECT_MANAGER';

    const where: Prisma.ProjectWhereInput = {
      companyId,
      ...(isPm && user?.id ? { managerId: user.id } : {}),
      OR: [
        { sourceEnquiry: null },
        {
          sourceEnquiry: {
            is: {
              companyId,
              status: 'CONVERTED',
            },
          },
        },
      ],
    };

    const [total, active, completed, agg] = await Promise.all([
      this.prisma.project.count({ where }),
      this.prisma.project.count({ where: { ...where, status: 'Active' } }),
      this.prisma.project.count({ where: { ...where, status: 'Completed' } }),
      this.prisma.project.aggregate({
        where,
        _sum: { projectValue: true },
      }),
    ]);

    return {
      total,
      active,
      completed,
      totalValue: Number(agg._sum.projectValue ?? 0),
    };
  }

  async findOne(
    companyId: string,
    id: string,
    user?: { id?: string; roleName?: string },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id, companyId },
      include: {
        client: { select: { id: true, code: true, name: true, email: true, phone: true } },
        manager: { select: { id: true, firstName: true, lastName: true, email: true } },
        teamLeader: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        sourceEnquiry: { select: { id: true, code: true, subject: true } },
        projectMembers: this.projectMembersInclude,
        tasks: {
          select: {
            id: true,
            title: true,
            status: true,
            priority: true,
            dueDate: true,
            assignedEmployee: {
              select: { id: true, employeeCode: true, firstName: true, lastName: true },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    const roleNorm = (user?.roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
    if (roleNorm === 'PROJECT_MANAGER' && user?.id && project.managerId !== user.id) {
      throw new ForbiddenException('You can only access projects you manage');
    }
    return project;
  }

  async createInTx(
    tx: Prisma.TransactionClient,
    companyId: string,
    data: {
      clientId: string;
      name: string;
      description?: string | null;
      managerId?: string | null;
      teamLeaderId?: string | null;
      startDate?: Date | null;
      status?: string;
      priority?: string;
      paymentStatus?: string;
    },
  ) {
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

    return tx.project.create({
      data: {
        companyId,
        code: nextCode,
        clientId: data.clientId,
        managerId: data.managerId ?? null,
        teamLeaderId: data.teamLeaderId ?? null,
        name: data.name.trim(),
        description: data.description?.trim() || null,
        startDate: data.startDate ?? null,
        status: data.status ?? 'Active',
        priority: data.priority ?? 'Medium',
        paymentStatus: data.paymentStatus ?? 'Pending',
        isActive: (data.status ?? 'Active') !== 'Archived',
      },
      include: {
        client: { select: { id: true, code: true, name: true } },
        manager: { select: { id: true, firstName: true, lastName: true } },
        teamLeader: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
        projectMembers: this.projectMembersInclude,
      },
    });
  }

  async create(companyId: string, dto: CreateProjectDto) {
    if (dto.enquiryId && !dto.managerId) {
      throw new BadRequestException(
        'Project Manager is required when converting an enquiry to a project',
      );
    }
    await this.validateClientAndManager(companyId, dto.clientId, dto.managerId);
    const validMemberIds = await this.validateMemberIds(companyId, dto.memberIds);

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const createdProject = await this.prisma.$transaction(async (tx) => {
          if (dto.enquiryId) {
            const lockedEnq = await tx.$queryRaw<
              Array<{ id: string; convertedProjectId: string | null }>
            >`SELECT id, "convertedProjectId" FROM enquiries WHERE id = ${dto.enquiryId} AND "companyId" = ${companyId} FOR UPDATE`;
            if (!lockedEnq.length) {
              throw new BadRequestException('Enquiry not found in your company');
            }
            if (lockedEnq[0].convertedProjectId) {
              throw new ConflictException(
                'Enquiry is already registered as a Project',
              );
            }
          }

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
              assignedTeam: dto.assignedTeam?.trim() || null,
              name: dto.name.trim(),
              description: dto.description?.trim() || null,
              status: dto.status ?? 'Active',
              priority: dto.priority ?? 'Medium',
              projectType: dto.projectType?.trim() || null,
              category: dto.category?.trim() || null,
              projectValue: dto.projectValue ?? null,
              advanceAmount: dto.advanceAmount ?? null,
              paymentStatus: dto.paymentStatus ?? 'Pending',
              paymentTerms: dto.paymentTerms?.trim() || null,
              paymentNotes: dto.paymentNotes?.trim() || null,
              objectives: dto.objectives?.trim() || null,
              scope: dto.scope?.trim() || null,
              techStack: Array.isArray(dto.techStack)
                ? dto.techStack.map((s) => String(s).trim()).filter(Boolean)
                : [],
              requiredSkills: Array.isArray(dto.requiredSkills)
                ? dto.requiredSkills.map((s) => String(s).trim()).filter(Boolean)
                : [],
              startDate: dto.startDate ? new Date(`${dto.startDate}T00:00:00.000Z`) : null,
              deadline: dto.deadline ? new Date(`${dto.deadline}T00:00:00.000Z`) : null,
              deliverables: Array.isArray(dto.deliverables)
                ? dto.deliverables.map((d) => String(d).trim()).filter(Boolean)
                : [],
              isActive: (dto.status ?? 'Active') !== 'Archived',
            },
            include: {
              client: { select: { id: true, code: true, name: true } },
              manager: { select: { id: true, firstName: true, lastName: true } },
              teamLeader: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
              projectMembers: this.projectMembersInclude,
            },
          });

          if (validMemberIds.length > 0) {
            await tx.projectMember.createMany({
              data: validMemberIds.map((employeeId) => ({
                companyId,
                projectId: project.id,
                employeeId,
              })),
              skipDuplicates: true,
            });
          }

          if (dto.enquiryId) {
            await tx.enquiry.update({
              where: { id: dto.enquiryId },
              data: {
                status: 'CONVERTED',
                convertedProjectId: project.id,
              },
            });
            await tx.followUp.updateMany({
              where: {
                companyId,
                enquiryId: dto.enquiryId,
                status: 'PENDING',
              },
              data: {
                status: 'COMPLETED',
                projectId: project.id,
              },
            });
            await tx.followUp.updateMany({
              where: {
                companyId,
                enquiryId: dto.enquiryId,
                projectId: null,
              },
              data: {
                projectId: project.id,
              },
            });
          }

          return project;
        });

        if (createdProject.managerId) {
          await this.notifyProjectManagerAssigned(
            companyId,
            createdProject.managerId,
            createdProject,
          );
        }

        return createdProject;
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

  async update(
    companyId: string,
    id: string,
    dto: UpdateProjectDto,
    user?: { id?: string; roleName?: string },
  ) {
    const existing = await this.findOne(companyId, id, user);
    await this.validateClientAndManager(companyId, dto.clientId, dto.managerId);
    const validMemberIds =
      dto.memberIds !== undefined
        ? await this.validateMemberIds(companyId, dto.memberIds)
        : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (validMemberIds !== undefined) {
        await tx.projectMember.deleteMany({
          where: {
            companyId,
            projectId: id,
            ...(validMemberIds.length > 0 ? { employeeId: { notIn: validMemberIds } } : {}),
          },
        });
        if (validMemberIds.length > 0) {
          await tx.projectMember.createMany({
            data: validMemberIds.map((employeeId) => ({
              companyId,
              projectId: id,
              employeeId,
            })),
            skipDuplicates: true,
          });
        }
      }

      return tx.project.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.clientId !== undefined ? { clientId: dto.clientId } : {}),
          ...(dto.managerId !== undefined ? { managerId: dto.managerId || null } : {}),
          ...(dto.teamLeaderId !== undefined ? { teamLeaderId: dto.teamLeaderId || null } : {}),
          ...(dto.assignedTeam !== undefined ? { assignedTeam: dto.assignedTeam?.trim() || null } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.status !== undefined
            ? { status: dto.status, isActive: dto.status !== 'Archived' }
            : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.projectType !== undefined ? { projectType: dto.projectType?.trim() || null } : {}),
          ...(dto.category !== undefined ? { category: dto.category?.trim() || null } : {}),
          ...(dto.projectValue !== undefined ? { projectValue: dto.projectValue } : {}),
          ...(dto.advanceAmount !== undefined ? { advanceAmount: dto.advanceAmount ?? null } : {}),
          ...(dto.paymentStatus !== undefined ? { paymentStatus: dto.paymentStatus } : {}),
          ...(dto.paymentTerms !== undefined ? { paymentTerms: dto.paymentTerms?.trim() || null } : {}),
          ...(dto.paymentNotes !== undefined ? { paymentNotes: dto.paymentNotes?.trim() || null } : {}),
          ...(dto.objectives !== undefined ? { objectives: dto.objectives?.trim() || null } : {}),
          ...(dto.scope !== undefined ? { scope: dto.scope?.trim() || null } : {}),
          ...(dto.techStack !== undefined
            ? { techStack: dto.techStack.map((s) => String(s).trim()).filter(Boolean) }
            : {}),
          ...(dto.requiredSkills !== undefined
            ? { requiredSkills: dto.requiredSkills.map((s) => String(s).trim()).filter(Boolean) }
            : {}),
          ...(dto.startDate !== undefined
            ? { startDate: dto.startDate ? new Date(`${dto.startDate}T00:00:00.000Z`) : null }
            : {}),
          ...(dto.deadline !== undefined
            ? { deadline: dto.deadline ? new Date(`${dto.deadline}T00:00:00.000Z`) : null }
            : {}),
          ...(dto.deliverables !== undefined
            ? { deliverables: dto.deliverables.map((d) => String(d).trim()).filter(Boolean) }
            : {}),
        },
        include: {
          client: { select: { id: true, code: true, name: true } },
          manager: { select: { id: true, firstName: true, lastName: true } },
          teamLeader: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          projectMembers: this.projectMembersInclude,
        },
      });
    });

    if (dto.managerId && dto.managerId !== existing.managerId) {
      await this.notifyProjectManagerAssigned(companyId, dto.managerId, updated);
    }

    return updated;
  }

  async updateStatus(
    companyId: string,
    id: string,
    status: string,
    user?: { id?: string; roleName?: string },
  ) {
    await this.findOne(companyId, id, user);
    return this.prisma.project.update({
      where: { id },
      data: { status, isActive: status !== 'Archived' },
    });
  }

  async getMembers(
    companyId: string,
    projectId: string,
    user?: { id?: string; roleName?: string },
  ) {
    await this.findOne(companyId, projectId, user);
    const members = await this.prisma.projectMember.findMany({
      where: { companyId, projectId },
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
    });
    return members.map((m) => m.employee);
  }

  async archive(
    companyId: string,
    id: string,
    user?: { id?: string; roleName?: string },
  ) {
    await this.findOne(companyId, id, user);
    return this.prisma.$transaction((tx) =>
      tx.project.update({
        where: { id },
        data: {
          isActive: false,
          isArchived: true,
          archivedAt: new Date(),
          status: 'Archived',
        },
      }),
    );
  }

  async restore(
    companyId: string,
    id: string,
    user?: { id?: string; roleName?: string },
  ) {
    await this.findOne(companyId, id, user);
    return this.prisma.$transaction((tx) =>
      tx.project.update({
        where: { id },
        data: {
          isActive: true,
          isArchived: false,
          archivedAt: null,
          status: 'Active',
        },
      }),
    );
  }
}
