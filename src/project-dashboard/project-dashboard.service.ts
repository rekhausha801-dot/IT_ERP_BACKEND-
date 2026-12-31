import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectDashboardFilterDto } from './dto/project-dashboard.dto';

@Injectable()
export class ProjectDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  private getKolkataTodayStart(): Date {
    const now = new Date();
    const kolkataStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    return new Date(`${kolkataStr}T00:00:00.000Z`);
  }

  private buildProjectWhere(
    companyId: string,
    userId: string,
    roleName: string | undefined,
    q: ProjectDashboardFilterDto,
  ): Prisma.ProjectWhereInput {
    const isPm = roleName?.toUpperCase().includes('PROJECT_MANAGER') || roleName?.toUpperCase().includes('PROJECT MANAGER');
    const where: Prisma.ProjectWhereInput = {
      companyId,
      isActive: true,
      ...(isPm ? { managerId: userId } : {}),
      ...(q.projectId ? { id: q.projectId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.teamId
        ? {
            projectMembers: {
              some: {
                employee: { departmentId: q.teamId },
              },
            },
          }
        : {}),
    };

    if (q.startDate && q.endDate) {
      const start = new Date(`${q.startDate}T00:00:00.000Z`);
      const end = new Date(`${q.endDate}T23:59:59.999Z`);
      where.AND = [
        { OR: [{ startDate: null }, { startDate: { lte: end } }] },
        { OR: [{ deadline: null }, { deadline: { gte: start } }] },
      ];
    }

    return where;
  }

  async getFilters(companyId: string, userId: string, roleName?: string) {
    const isPm = roleName?.toUpperCase().includes('PROJECT_MANAGER') || roleName?.toUpperCase().includes('PROJECT MANAGER');
    const [projects, departments] = await Promise.all([
      this.prisma.project.findMany({
        where: { companyId, isActive: true, ...(isPm ? { managerId: userId } : {}) },
        select: { id: true, code: true, name: true, status: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.department.findMany({
        where: { companyId, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    const statuses = Array.from(new Set(projects.map((p) => p.status).filter(Boolean)));
    return { projects, teams: departments, statuses };
  }

  async getSummary(companyId: string, userId: string, roleName: string | undefined, q: ProjectDashboardFilterDto) {
    const where = this.buildProjectWhere(companyId, userId, roleName, q);
    const today = this.getKolkataTodayStart();

    const [total, active, completed, onHold, upcoming, overdue] = await Promise.all([
      this.prisma.project.count({ where }),
      this.prisma.project.count({ where: { ...where, status: { in: ['Active', 'In Progress'] } } }),
      this.prisma.project.count({ where: { ...where, status: 'Completed' } }),
      this.prisma.project.count({ where: { ...where, status: 'On Hold' } }),
      this.prisma.project.count({ where: { ...where, startDate: { gt: today } } }),
      this.prisma.project.count({
        where: { ...where, status: { not: 'Completed' }, deadline: { lt: today } },
      }),
    ]);

    return { total, active, completed, onHold, upcoming, overdue };
  }

  async getTaskOverview(companyId: string, userId: string, roleName: string | undefined, q: ProjectDashboardFilterDto) {
    const projectWhere = this.buildProjectWhere(companyId, userId, roleName, q);
    const grouped = await this.prisma.task.groupBy({
      by: ['status'],
      where: { companyId, project: projectWhere },
      _count: { id: true },
    });

    const byStatus: Record<string, number> = {
      'To Do': 0,
      'In Progress': 0,
      Review: 0,
      Done: 0,
    };
    let total = 0;
    for (const g of grouped) {
      byStatus[g.status] = g._count.id;
      total += g._count.id;
    }

    return { total, byStatus };
  }

  async getTeamPerformance(companyId: string, userId: string, roleName: string | undefined, q: ProjectDashboardFilterDto) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 10;
    const departments = await this.prisma.department.findMany({
      where: { companyId, isActive: true, ...(q.teamId ? { id: q.teamId } : {}) },
      include: {
        employees: {
          where: { isActive: true },
          select: { id: true },
        },
      },
      orderBy: { name: 'asc' },
      skip: (page - 1) * limit,
      take: limit,
    });

    const empIds = departments.flatMap((d) => d.employees.map((e) => e.id));
    const projectWhere = this.buildProjectWhere(companyId, userId, roleName, q);
    const taskCounts = empIds.length
      ? await this.prisma.task.groupBy({
          by: ['assignedEmployeeId', 'status'],
          where: {
            companyId,
            assignedEmployeeId: { in: empIds },
            project: projectWhere,
          },
          _count: { id: true },
        })
      : [];

    const items = departments.map((dept) => {
      const deptEmpIds = new Set(dept.employees.map((e) => e.id));
      let assigned = 0;
      let completed = 0;
      let pending = 0;
      for (const row of taskCounts) {
        if (row.assignedEmployeeId && deptEmpIds.has(row.assignedEmployeeId)) {
          assigned += row._count.id;
          if (row.status === 'Done') completed += row._count.id;
          else pending += row._count.id;
        }
      }
      return {
        teamId: dept.id,
        teamName: dept.name,
        teamLeader: '-',
        employees: dept.employees.length,
        assigned,
        completed,
        pending,
      };
    });

    const total = await this.prisma.department.count({
      where: { companyId, isActive: true, ...(q.teamId ? { id: q.teamId } : {}) },
    });

    return { items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async getTimeline(companyId: string, userId: string, roleName: string | undefined, q: ProjectDashboardFilterDto) {
    const where = this.buildProjectWhere(companyId, userId, roleName, q);
    const projects = await this.prisma.project.findMany({
      where,
      select: {
        id: true,
        name: true,
        startDate: true,
        deadline: true,
        status: true,
        tasks: { select: { status: true } },
      },
      orderBy: { startDate: 'asc' },
      take: 20,
    });

    return projects.map((p) => {
      const totalTasks = p.tasks.length;
      const doneTasks = p.tasks.filter((t) => t.status === 'Done').length;
      const progress = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
      return {
        id: p.id,
        name: p.name,
        startDate: p.startDate,
        endDate: p.deadline,
        status: p.status,
        progress,
      };
    });
  }

  async getActivities(companyId: string, userId: string, roleName: string | undefined, q: ProjectDashboardFilterDto) {
    const projectWhere = this.buildProjectWhere(companyId, userId, roleName, q);
    const [projects, tasks] = await Promise.all([
      this.prisma.project.findMany({
        where: projectWhere,
        select: { id: true, name: true, createdAt: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
      this.prisma.task.findMany({
        where: { companyId, project: projectWhere },
        select: { id: true, title: true, createdAt: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
    ]);

    const combined = [
      ...projects.map((p) => ({
        id: `prj-${p.id}`,
        who: 'Project',
        what: `${p.name} ${p.updatedAt.getTime() === p.createdAt.getTime() ? 'created' : 'updated'}`,
        when: p.updatedAt.toISOString(),
      })),
      ...tasks.map((t) => ({
        id: `tsk-${t.id}`,
        who: 'Task',
        what: `${t.title} ${t.updatedAt.getTime() === t.createdAt.getTime() ? 'created' : 'updated'}`,
        when: t.updatedAt.toISOString(),
      })),
    ]
      .sort((a, b) => new Date(b.when).getTime() - new Date(a.when).getTime())
      .slice(0, 20);

    return combined;
  }

  async getProgress(companyId: string, userId: string, roleName: string | undefined, q: ProjectDashboardFilterDto) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 10;
    const where = this.buildProjectWhere(companyId, userId, roleName, q);

    const [projects, total] = await Promise.all([
      this.prisma.project.findMany({
        where,
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          tasks: { select: { status: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.project.count({ where }),
    ]);

    const items = projects.map((p) => {
      const totalTasks = p.tasks.length;
      const completedTasks = p.tasks.filter((t) => t.status === 'Done').length;
      const progress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        status: p.status,
        completedTasks,
        totalTasks,
        progress,
      };
    });

    return { items, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }
}
