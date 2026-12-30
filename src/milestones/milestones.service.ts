import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateMilestoneDto, UpdateMilestoneDto } from './dto/milestone.dto';

@Injectable()
export class MilestonesService {
  constructor(private readonly prisma: PrismaService) {}

  private validateDueDateWithinProject(dueDate: Date, project: { startDate: Date | null; deadline: Date | null }) {
    if (project.startDate && dueDate < project.startDate) {
      throw new BadRequestException('Milestone due date cannot be before project start date');
    }
    if (project.deadline && dueDate > project.deadline) {
      throw new BadRequestException('Milestone due date cannot be after project end date');
    }
  }

  private isProjectManagerOnly(user?: { roleName?: string }): boolean {
    return (
      (user?.roleName || '').trim().toUpperCase().replace(/\s+/g, '_') ===
      'PROJECT_MANAGER'
    );
  }

  private assertPmProjectOwnership(
    project: { managerId: string | null },
    user?: { id?: string; roleName?: string },
  ) {
    if (this.isProjectManagerOnly(user) && user?.id && project.managerId !== user.id) {
      throw new ForbiddenException('You can only access milestones of projects you manage');
    }
  }

  async findAll(
    companyId: string,
    projectId?: string,
    user?: { id?: string; roleName?: string },
  ) {
    const isPm = this.isProjectManagerOnly(user);
    if (isPm && projectId) {
      const proj = await this.prisma.project.findFirst({
        where: { id: projectId, companyId },
        select: { id: true, managerId: true },
      });
      if (!proj) throw new NotFoundException('Project not found for this company');
      this.assertPmProjectOwnership(proj, user);
    }

    return this.prisma.milestone.findMany({
      where: {
        companyId,
        ...(projectId ? { projectId } : {}),
        ...(isPm && user?.id ? { project: { managerId: user.id } } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true, startDate: true, deadline: true } },
        tasks: { select: { id: true, title: true, status: true, dueDate: true } },
      },
      orderBy: { dueDate: 'asc' },
    });
  }

  async getStats(
    companyId: string,
    user?: { id?: string; roleName?: string },
  ) {
    const isPm = this.isProjectManagerOnly(user);
    const where: Prisma.MilestoneWhereInput = {
      companyId,
      ...(isPm && user?.id ? { project: { managerId: user.id } } : {}),
    };

    const [total, notStarted, inProgress, completed] = await Promise.all([
      this.prisma.milestone.count({ where }),
      this.prisma.milestone.count({ where: { ...where, status: 'Not Started' } }),
      this.prisma.milestone.count({ where: { ...where, status: 'In Progress' } }),
      this.prisma.milestone.count({ where: { ...where, status: 'Completed' } }),
    ]);

    return { total, notStarted, inProgress, completed };
  }

  async create(
    companyId: string,
    dto: CreateMilestoneDto,
    user?: { id?: string; roleName?: string },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, companyId },
    });
    if (!project) {
      throw new NotFoundException('Project not found for this company');
    }
    this.assertPmProjectOwnership(project, user);

    const dueDate = new Date(dto.dueDate);
    this.validateDueDateWithinProject(dueDate, project);

    const trimmedName = dto.name.trim();
    const dup = await this.prisma.milestone.findFirst({
      where: {
        companyId,
        projectId: project.id,
        name: { equals: trimmedName, mode: 'insensitive' },
      },
    });
    if (dup) {
      throw new ConflictException('A milestone with this name already exists in this project');
    }

    return this.prisma.milestone.create({
      data: {
        companyId,
        projectId: project.id,
        name: trimmedName,
        description: dto.description ?? null,
        dueDate,
        status: dto.status ?? 'Not Started',
      },
      include: {
        project: { select: { id: true, code: true, name: true, startDate: true, deadline: true } },
        tasks: { select: { id: true, title: true, status: true, dueDate: true } },
      },
    });
  }

  async update(
    companyId: string,
    id: string,
    dto: UpdateMilestoneDto,
    user?: { id?: string; roleName?: string },
  ) {
    const existing = await this.prisma.milestone.findFirst({
      where: { id, companyId },
      include: { project: true },
    });
    if (!existing) {
      throw new NotFoundException('Milestone not found for this company');
    }
    this.assertPmProjectOwnership(existing.project, user);

    const dueDate = dto.dueDate ? new Date(dto.dueDate) : existing.dueDate;
    if (dto.dueDate) {
      this.validateDueDateWithinProject(dueDate, existing.project);
    }

    if (dto.name !== undefined) {
      const trimmedName = dto.name.trim();
      const dup = await this.prisma.milestone.findFirst({
        where: {
          companyId,
          projectId: existing.projectId,
          name: { equals: trimmedName, mode: 'insensitive' },
          id: { not: id },
        },
      });
      if (dup) {
        throw new ConflictException('A milestone with this name already exists in this project');
      }
    }

    return this.prisma.milestone.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.dueDate !== undefined ? { dueDate } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true, startDate: true, deadline: true } },
        tasks: { select: { id: true, title: true, status: true, dueDate: true } },
      },
    });
  }

  async remove(
    companyId: string,
    id: string,
    user?: { id?: string; roleName?: string },
  ) {
    const existing = await this.prisma.milestone.findFirst({
      where: { id, companyId },
      include: {
        project: { select: { managerId: true } },
        _count: { select: { tasks: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException('Milestone not found for this company');
    }
    this.assertPmProjectOwnership(existing.project, user);
    if (existing._count.tasks > 0) {
      throw new BadRequestException('Cannot delete milestone that has existing tasks');
    }
    return this.prisma.milestone.delete({ where: { id } });
  }
}
