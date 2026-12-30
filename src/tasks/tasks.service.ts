
import { BadRequestException, ForbiddenException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateTaskDto, UpdateTaskDto } from './dto/task.dto';

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
  ) { }

  private getTodayIstUtcMidnight(): Date {
    const todayIstStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    return new Date(`${todayIstStr}T00:00:00.000Z`);
  }

  private async notifyManagerTaskStatusChanged(params: {
    companyId: string;
    managerId?: string | null;
    actorUserId?: string;
    taskTitle: string;
    projectCode?: string | null;
    oldStatus: string;
    newStatus: string;
    assigneeName?: string;
  }) {
    if (!params.managerId) return;
    if (params.oldStatus === params.newStatus) return;
    if (params.actorUserId && params.actorUserId === params.managerId) return;

    try {
      const actorLabel = params.assigneeName || 'An assignee';
      const projLabel = params.projectCode ? ` (${params.projectCode})` : '';
      await this.notificationsService.createForUser({
        companyId: params.companyId,
        userId: params.managerId,
        type: 'TASK_STATUS_CHANGED',
        title: 'Task Status Updated',
        message: `${actorLabel} changed "${params.taskTitle}"${projLabel} from ${params.oldStatus} to ${params.newStatus}.`,
        link: '/app/hr/tasks',
      });
    } catch (error) {
      this.logger.error(
        `Failed to create TASK_STATUS_CHANGED notification for manager ${params.managerId}`,
        error,
      );
    }
  }

  private escapeHtml(val: string): string {
    return val
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private async sendAssignmentEmail(
    task: {
      title: string;
      description?: string | null;
      dueDate?: Date | null;
      project?: { name: string } | null;
      assignedEmployee?: {
        firstName: string;
        lastName: string;
        email?: string | null;
        user?: { email?: string | null } | null;
      } | null;
    },
    assignerName: string,
  ): Promise<{ emailSent: boolean; emailWarning?: string }> {
    const emp = task.assignedEmployee;
    if (!emp) return { emailSent: false };
    const recipientEmail = emp.email?.trim() || emp.user?.email?.trim() || '';
    if (!recipientEmail) {
      this.logger.warn(`Task assignment email skipped for task "${task.title}": employee has no email`);
      return {
        emailSent: false,
        emailWarning: 'Task assigned, but email not sent (employee has no email)',
      };
    }

    const configuredUrl = (
      this.configService.get<string>('APP_URL') ||
      this.configService.get<string>('FRONTEND_URL')
    )?.trim();
    if (
      !configuredUrl &&
      (this.configService.get<string>('nodeEnv') ?? 'development') === 'production'
    ) {
      throw new InternalServerErrorException('FRONTEND_URL is not configured');
    }
    const appUrl = (configuredUrl || 'http://localhost:5173').replace(/\/$/, '');
    const myTasksUrl = `${appUrl}/app/employee/projects-tasks`;
    const dueStr = task.dueDate ? task.dueDate.toISOString().split('T')[0] : 'Not set';
    const html = `
      <p>Hello ${this.escapeHtml(`${emp.firstName} ${emp.lastName}`.trim())},</p>
      <p>You have been assigned a new task by <strong>${this.escapeHtml(assignerName)}</strong>:</p>
      <ul>
        <li><strong>Task:</strong> ${this.escapeHtml(task.title)}</li>
        <li><strong>Project:</strong> ${this.escapeHtml(task.project?.name || '—')}</li>
        <li><strong>Description:</strong> ${this.escapeHtml(task.description || '—')}</li>
        <li><strong>Due Date:</strong> ${this.escapeHtml(dueStr)}</li>
      </ul>
      <p><a href="${this.escapeHtml(myTasksUrl)}">View My Tasks</a></p>
    `;

    const text = [
      `Hello ${`${emp.firstName} ${emp.lastName}`.trim()},`,
      '',
      `You have been assigned a new task by ${assignerName}:`,
      `Task: ${task.title}`,
      `Project: ${task.project?.name || '—'}`,
      `Description: ${task.description || '—'}`,
      `Due Date: ${dueStr}`,
      '',
      `View My Tasks: ${myTasksUrl}`,
    ].join('\n');

    try {
      this.logger.log(`Sending task assignment email to ${recipientEmail} for task "${task.title}"`);
      const info = (await Promise.race([
        this.mailService.sendMail({
          to: recipientEmail,
          subject: `Task Assigned: ${task.title}`,
          fromName: 'IT ERP',
          text,
          html,
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('SMTP timeout')), 15000)),
      ])) as { messageId?: string; accepted?: unknown; rejected?: unknown; response?: string };
      this.logger.log(
        `Task assignment email sent to ${recipientEmail}: messageId=${info?.messageId}, accepted=${JSON.stringify(info?.accepted)}, rejected=${JSON.stringify(info?.rejected)}, response=${info?.response}`,
      );
      return { emailSent: true };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'SMTP error';
      this.logger.error(`Failed to send task assignment email to ${recipientEmail}: ${errMsg}`, err);
      return {
        emailSent: false,
        emailWarning: 'Task assigned, but email not sent',
      };
    }
  }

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
    userId?: string,
    roleName?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, companyId },
    });
    if (!project) {
      throw new NotFoundException('Project not found for this company');
    }
    if (roleName === 'PROJECT_MANAGER' && userId && project.managerId !== userId) {
      throw new ForbiddenException('You can only manage tasks for your own projects');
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
    }

    return project;
  }

  async findMyTasks(companyId: string, employeeId?: string | null) {
    if (!employeeId) {
      throw new ForbiddenException('No employee profile linked to this user');
    }
    return this.prisma.task.findMany({
      where: { companyId, assignedEmployeeId: employeeId },
      include: {
        project: { select: { id: true, code: true, name: true } },
        milestone: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateMyTaskStatus(
    companyId: string,
    employeeId: string | null | undefined,
    taskId: string,
    status: string,
    actorUserId?: string,
  ) {
    if (!employeeId) {
      throw new ForbiddenException('No employee profile linked to this user');
    }
    const existing = await this.prisma.task.findFirst({
      where: { id: taskId, companyId },
      include: {
        project: { select: { id: true, code: true, name: true, managerId: true } },
        assignedEmployee: { select: { firstName: true, lastName: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException('Task not found');
    }
    if (existing.assignedEmployeeId !== employeeId) {
      throw new ForbiddenException('Only the assigned employee can update task status');
    }
    const updated = await this.prisma.task.update({
      where: { id: taskId },
      data: { status },
      include: {
        project: { select: { id: true, code: true, name: true } },
        milestone: { select: { id: true, name: true } },
      },
    });

    const assigneeName = existing.assignedEmployee
      ? `${existing.assignedEmployee.firstName} ${existing.assignedEmployee.lastName}`.trim()
      : undefined;

    await this.notifyManagerTaskStatusChanged({
      companyId,
      managerId: existing.project?.managerId,
      actorUserId,
      taskTitle: existing.title,
      projectCode: existing.project?.code,
      oldStatus: existing.status,
      newStatus: status,
      assigneeName,
    });

    return updated;
  }

  async findAll(
    companyId: string,
    projectId?: string,
    milestoneId?: string,
    userId?: string,
    roleName?: string,
  ) {
    return this.prisma.task.findMany({
      where: {
        companyId,
        ...(projectId ? { projectId } : {}),
        ...(milestoneId ? { milestoneId } : {}),
        ...(roleName === 'PROJECT_MANAGER' && userId
          ? { project: { companyId, managerId: userId } }
          : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        milestone: { select: { id: true, name: true } },
        assignedEmployee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async create(
    companyId: string,
    dto: CreateTaskDto,
    assignerName = 'Manager',
    userId?: string,
    roleName?: string,
  ) {
    const project = await this.validateRelations(
      companyId,
      dto.projectId,
      dto.milestoneId,
      dto.assignedEmployeeId,
      userId,
      roleName,
    );

    const dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (dueDate) {
      this.validateDueDateWithinProject(dueDate, project);
    }

    const created = await this.prisma.task.create({
      data: {
        companyId,
        projectId: project.id,
        milestoneId: dto.milestoneId ?? null,
        assignedEmployeeId: dto.assignedEmployeeId ?? null,
        assignedByName: dto.assignedEmployeeId ? assignerName : null,
        title: dto.title.trim(),
        description: dto.description ?? null,
        status: dto.status ?? 'To Do',
        priority: dto.priority ?? 'Medium',
        dueDate,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        module: dto.module ?? null,
        taskType: dto.taskType ?? null,
        estimatedHours: dto.estimatedHours !== undefined ? Number(dto.estimatedHours) : null,
        remarks: dto.remarks ?? null,
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        milestone: { select: { id: true, name: true } },
        assignedEmployee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            email: true,
            user: { select: { email: true } },
          },
        },
      },
    });

    const mailResult = created.assignedEmployeeId
      ? await this.sendAssignmentEmail(created, assignerName)
      : { emailSent: false };

    return {
      ...created,
      emailSent: mailResult.emailSent,
      ...(mailResult.emailWarning ? { emailWarning: mailResult.emailWarning } : {}),
    };
  }

  async update(
    companyId: string,
    id: string,
    dto: UpdateTaskDto,
    assignerName = 'Manager',
    userId?: string,
    roleName?: string,
  ) {
    const existing = await this.prisma.task.findFirst({
      where: { id, companyId },
      include: { project: true },
    });
    if (!existing) {
      throw new NotFoundException('Task not found for this company');
    }

    const assignedChanged =
      dto.assignedEmployeeId !== undefined && dto.assignedEmployeeId !== existing.assignedEmployeeId;

    await this.validateRelations(
      companyId,
      existing.projectId,
      dto.milestoneId,
      assignedChanged ? dto.assignedEmployeeId : undefined,
      userId,
      roleName,
    );

    const dueDate = dto.dueDate ? new Date(dto.dueDate) : undefined;
    if (dueDate) {
      this.validateDueDateWithinProject(dueDate, existing.project);
    }

    const todayUtcMidnight = this.getTodayIstUtcMidnight();
    const shouldResetOverdueNotified =
      dueDate !== undefined && dueDate >= todayUtcMidnight && existing.overdueNotifiedAt !== null;

    const updated = await this.prisma.task.update({
      where: { id },
      data: {
        ...(dto.milestoneId !== undefined ? { milestoneId: dto.milestoneId || null } : {}),
        ...(dto.assignedEmployeeId !== undefined ? { assignedEmployeeId: dto.assignedEmployeeId || null } : {}),
        ...(assignedChanged
          ? { assignedByName: dto.assignedEmployeeId ? assignerName : null }
          : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dueDate !== undefined ? { dueDate } : {}),
        ...(shouldResetOverdueNotified ? { overdueNotifiedAt: null } : {}),
        ...(dto.startDate !== undefined ? { startDate: dto.startDate ? new Date(dto.startDate) : null } : {}),
        ...(dto.module !== undefined ? { module: dto.module || null } : {}),
        ...(dto.taskType !== undefined ? { taskType: dto.taskType || null } : {}),
        ...(dto.estimatedHours !== undefined ? { estimatedHours: dto.estimatedHours !== null ? Number(dto.estimatedHours) : null } : {}),
        ...(dto.remarks !== undefined ? { remarks: dto.remarks || null } : {}),
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        milestone: { select: { id: true, name: true } },
        assignedEmployee: {
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            email: true,
            user: { select: { email: true } },
          },

        },
      },
    });

    if (dto.status !== undefined) {
      const assigneeName = updated.assignedEmployee
        ? `${updated.assignedEmployee.firstName} ${updated.assignedEmployee.lastName}`.trim()
        : undefined;
      await this.notifyManagerTaskStatusChanged({
        companyId,
        managerId: existing.project?.managerId,
        actorUserId: userId,
        taskTitle: updated.title,
        projectCode: existing.project?.code,
        oldStatus: existing.status,
        newStatus: dto.status,
        assigneeName,
      });
    }

    const mailResult =
      assignedChanged && updated.assignedEmployeeId
        ? await this.sendAssignmentEmail(updated, assignerName)
        : { emailSent: false };

    return {
      ...updated,
      emailSent: mailResult.emailSent,
      ...(mailResult.emailWarning ? { emailWarning: mailResult.emailWarning } : {}),
    };
  }

  @Cron('0 9 * * *', { timeZone: 'Asia/Kolkata' })
  async notifyOverdueTasks() {
    try {
      const todayUtcMidnight = this.getTodayIstUtcMidnight();
      const overdueTasks = await this.prisma.task.findMany({
        where: {
          dueDate: { lt: todayUtcMidnight },
          status: { not: 'Done' },
          overdueNotifiedAt: null,
          project: {
            managerId: { not: null },
            isActive: true,
          },
        },
        select: {
          id: true,
          companyId: true,
          title: true,
          project: {
            select: {
              id: true,
              code: true,
              name: true,
              managerId: true,
            },
          },
        },
      });

      for (const task of overdueTasks) {
        if (!task.project?.managerId) continue;
        const claimed = await this.prisma.task.updateMany({
          where: { id: task.id, overdueNotifiedAt: null },
          data: { overdueNotifiedAt: new Date() },
        });
        if (claimed.count === 0) continue;

        try {
          const projectLabel = task.project.code
            ? `${task.project.code} - ${task.project.name}`
            : task.project.name;
          await this.notificationsService.createForUser({
            companyId: task.companyId,
            userId: task.project.managerId,
            type: 'TASK_OVERDUE',
            title: 'Task Overdue',
            message: `Task "${task.title}" in ${projectLabel} is overdue.`,
            link: '/app/hr/tasks',
          });
        } catch (err) {
          this.logger.error(
            `Failed to create TASK_OVERDUE notification for task ${task.id}`,
            err,
          );
          await this.prisma.task
            .update({
              where: { id: task.id },
              data: { overdueNotifiedAt: null },
            })
            .catch(() => { });
        }
      }
    } catch (error) {
      this.logger.error('Failed to run overdue task notification cron', error);
    }
  }
}
