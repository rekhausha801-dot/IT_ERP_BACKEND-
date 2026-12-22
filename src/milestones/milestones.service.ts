import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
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

  async findAll(companyId: string, projectId?: string) {
    return this.prisma.milestone.findMany({
      where: {
        companyId,
        ...(projectId ? { projectId } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true, startDate: true, deadline: true } },
        tasks: { select: { id: true, title: true, status: true, dueDate: true } },
      },
      orderBy: { dueDate: 'asc' },
    });
  }

  async create(companyId: string, dto: CreateMilestoneDto) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, companyId },
    });
    if (!project) {
      throw new NotFoundException('Project not found for this company');
    }

    const dueDate = new Date(dto.dueDate);
    this.validateDueDateWithinProject(dueDate, project);

    return this.prisma.milestone.create({
      data: {
        companyId,
        projectId: project.id,
        name: dto.name.trim(),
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

  async update(companyId: string, id: string, dto: UpdateMilestoneDto) {
    const existing = await this.prisma.milestone.findFirst({
      where: { id, companyId },
      include: { project: true },
    });
    if (!existing) {
      throw new NotFoundException('Milestone not found for this company');
    }

    const dueDate = dto.dueDate ? new Date(dto.dueDate) : existing.dueDate;
    if (dto.dueDate) {
      this.validateDueDateWithinProject(dueDate, existing.project);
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
}
