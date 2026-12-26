import {
  BadRequestException,
  ConflictException,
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
          sourceEnquiry: { select: { id: true, code: true } },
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

  async findOne(companyId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, companyId },
      include: {
        client: { select: { id: true, code: true, name: true, email: true, phone: true } },
        manager: { select: { id: true, firstName: true, lastName: true, email: true } },
        sourceEnquiry: { select: { id: true, code: true, subject: true } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  async create(companyId: string, dto: CreateProjectDto) {
    await this.validateClientAndManager(companyId, dto.clientId, dto.managerId);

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
        const createdProject = await this.prisma.$transaction(async (tx) => {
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
              name: dto.name.trim(),
              description: dto.description ?? null,
              status: dto.status ?? 'Active',
              priority: dto.priority ?? 'Medium',
              projectValue: dto.projectValue ?? null,
              paymentStatus: dto.paymentStatus ?? 'Pending',
              startDate: dto.startDate ? new Date(`${dto.startDate}T00:00:00.000Z`) : null,
              deadline: dto.deadline ? new Date(`${dto.deadline}T00:00:00.000Z`) : null,
              isActive: (dto.status ?? 'Active') !== 'Archived',
            },
            include: {
              client: { select: { id: true, code: true, name: true } },
              manager: { select: { id: true, firstName: true, lastName: true } },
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

  async update(companyId: string, id: string, dto: UpdateProjectDto) {
    const existing = await this.findOne(companyId, id);
    await this.validateClientAndManager(companyId, dto.clientId, dto.managerId);

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.clientId !== undefined ? { clientId: dto.clientId } : {}),
        ...(dto.managerId !== undefined ? { managerId: dto.managerId } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.status !== undefined
          ? { status: dto.status, isActive: dto.status !== 'Archived' }
          : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.projectValue !== undefined ? { projectValue: dto.projectValue } : {}),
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
      },
    });

    if (dto.managerId && dto.managerId !== existing.managerId) {
      await this.notifyProjectManagerAssigned(companyId, dto.managerId, updated);
    }

    return updated;
  }

  async updateStatus(companyId: string, id: string, status: string) {
    await this.findOne(companyId, id);
    return this.prisma.project.update({
      where: { id },
      data: { status, isActive: status !== 'Archived' },
    });
  }

  async getMembers(companyId: string, projectId: string) {
    await this.findOne(companyId, projectId);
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

  async archive(companyId: string, id: string) {
    await this.findOne(companyId, id);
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

  async restore(companyId: string, id: string) {
    await this.findOne(companyId, id);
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
