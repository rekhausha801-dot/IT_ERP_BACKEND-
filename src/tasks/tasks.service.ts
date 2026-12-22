import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTaskDto, UpdateTaskDto } from './dto/task.dto';

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  private validateDueDateWithinProject(dueDate: Date, project: { startDate: Date | null; deadline: Date | null }) {
    if (project.startDate && dueDate < project.startDate) {
      throw new BadRequestException('Task due date cannot be before project start date');
    }
    if (project.deadline && dueDate > project.deadline) {
      throw new BadRequestException('Task due date cannot be after project end date');
    }
  }

  private async validateRelations(
    companyId: string,
    projectId: string,
    milestoneId?: string,
    assignedEmployeeId?: string,
    validateProjectMembership = true,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, companyId },
    });
    if (!project) {
      throw new NotFoundException('Project not found for this company');
    }

    if (milestoneId) {
      const milestone = await this.prisma.milestone.findFirst({
        where: { id: milestoneId, companyId, projectId },
      });
      if (!milestone) {
        throw new BadRequestException('Milestone not found or does not belong to this project');
      }
    }

    if (assignedEmployeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: assignedEmployeeId, companyId, isActive: true },
      });
      if (!emp) {
        throw new BadRequestException('Assigned employee not found or inactive in your company');
      }

      if (validateProjectMembership) {
        const isTeamLeader = project.teamLeaderId === assignedEmployeeId;
        if (!isTeamLeader) {
          const membership = await this.prisma.projectMember.findFirst({
            where: { companyId, projectId, employeeId: assignedEmployeeId },
            select: { id: true },
          });
          if (!membership) {
            throw new BadRequestException('Assigned employee must be a member of this project');
          }
        }
      }
    }

    return project;
  }

  async findAll(companyId: string, projectId?: string, milestoneId?: string) {
    return this.prisma.task.findMany({
      where: {
        companyId,
        ...(projectId ? { projectId } : {}),
        ...(milestoneId ? { milestoneId } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        milestone: { select: { id: true, name: true } },
        assignedEmployee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(companyId: string, dto: CreateTaskDto) {
    const project = await this.validateRelations(
      companyId,
      dto.projectId,
      dto.milestoneId,
      dto.assignedEmployeeId,
    );

    const dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (dueDate) {
      this.validateDueDateWithinProject(dueDate, project);
    }

    return this.prisma.task.create({
      data: {
        companyId,
        projectId: project.id,
        milestoneId: dto.milestoneId ?? null,
        assignedEmployeeId: dto.assignedEmployeeId ?? null,
        title: dto.title.trim(),
        description: dto.description ?? null,
        status: dto.status ?? 'To Do',
        priority: dto.priority ?? 'Medium',
        dueDate,
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        milestone: { select: { id: true, name: true } },
        assignedEmployee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
    });
  }

  async update(companyId: string, id: string, dto: UpdateTaskDto) {
    const existing = await this.prisma.task.findFirst({
      where: { id, companyId },
      include: { project: true },
    });
    if (!existing) {
      throw new NotFoundException('Task not found for this company');
    }

    const assigneeChanged =
      dto.assignedEmployeeId !== undefined &&
      (dto.assignedEmployeeId || null) !== (existing.assignedEmployeeId || null);

    await this.validateRelations(
      companyId,
      existing.projectId,
      dto.milestoneId,
      dto.assignedEmployeeId,
      assigneeChanged,
    );

    const dueDate = dto.dueDate ? new Date(dto.dueDate) : undefined;
    if (dueDate) {
      this.validateDueDateWithinProject(dueDate, existing.project);
    }

    return this.prisma.task.update({
      where: { id },
      data: {
        ...(dto.milestoneId !== undefined ? { milestoneId: dto.milestoneId || null } : {}),
        ...(dto.assignedEmployeeId !== undefined ? { assignedEmployeeId: dto.assignedEmployeeId || null } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dueDate !== undefined ? { dueDate } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        milestone: { select: { id: true, name: true } },
        assignedEmployee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
    });
  }
}
