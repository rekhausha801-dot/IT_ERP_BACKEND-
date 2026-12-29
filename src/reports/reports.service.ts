import { ForbiddenException, Injectable } from '@nestjs/common';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsOverviewQueryDto } from './dto/reports.dto';

function normalizeStatus(status?: string | null): string {
  return (status || '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
}

function getTodayUtcDate(): Date {
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return new Date(`${todayStr}T00:00:00.000Z`);
}

function parseDateBound(raw?: string, endOfDay = false): Date | null {
  if (!raw?.trim()) return null;
  const ymd = raw.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  return new Date(`${ymd}T${endOfDay ? '23:59:59.999Z' : '00:00:00.000Z'}`);
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private isProjectManagerOnly(roleName?: string | null): boolean {
    const norm = (roleName || '').trim().toUpperCase().replace(/\s+/g, '_');
    return norm === 'PROJECT_MANAGER';
  }

  private classifyProjectStatus(
    status?: string | null,
    deadline?: Date | null,
    today = getTodayUtcDate(),
  ): 'Active' | 'Completed' | 'Delayed' | 'On Hold' {
    const s = normalizeStatus(status);
    if (s === 'completed' || s === 'done') return 'Completed';
    if (s === 'delayed' || s === 'overdue') return 'Delayed';
    if (s === 'on hold' || s === 'hold' || s === 'paused') return 'On Hold';
    if (deadline && deadline.getTime() < today.getTime()) return 'Delayed';
    return 'Active';
  }

  private classifyTaskStatus(
    status?: string | null,
    dueDate?: Date | null,
    today = getTodayUtcDate(),
  ): 'Completed' | 'Active' | 'Overdue' {
    const s = normalizeStatus(status);
    if (s === 'done' || s === 'completed') return 'Completed';
    if (dueDate && dueDate.getTime() < today.getTime()) return 'Overdue';
    return 'Active';
  }

  async getFilterOptions(user: AuthenticatedUser) {
    const isPm = this.isProjectManagerOnly(user.roleName);

    const projects = await this.prisma.project.findMany({
      where: {
        companyId: user.companyId,
        isArchived: false,
        ...(isPm ? { managerId: user.id } : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        clientId: true,
        assignedTeam: true,
        teamLeaderId: true,
        client: { select: { id: true, name: true } },
        projectMembers: { select: { employeeId: true } },
        tasks: { select: { assignedEmployeeId: true } },
      },
      orderBy: { name: 'asc' },
    });

    const clientMap = new Map<string, { id: string; name: string }>();
    const teamNameSet = new Set<string>();
    const devIds = new Set<string>();

    for (const p of projects) {
      if (p.client) clientMap.set(p.client.id, p.client);
      if (p.assignedTeam?.trim()) teamNameSet.add(p.assignedTeam.trim());
      if (p.teamLeaderId) devIds.add(p.teamLeaderId);
      p.projectMembers.forEach((m) => devIds.add(m.employeeId));
      p.tasks.forEach((t) => {
        if (t.assignedEmployeeId) devIds.add(t.assignedEmployeeId);
      });
    }

    const [clients, teams, developers] = await Promise.all([
      isPm
        ? Promise.resolve(Array.from(clientMap.values()))
        : this.prisma.client.findMany({
            where: { companyId: user.companyId },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          }),
      isPm
        ? Promise.resolve(
            Array.from(teamNameSet)
              .sort()
              .map((name) => ({ id: name, name })),
          )
        : this.prisma.team.findMany({
            where: { companyId: user.companyId },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          }),
      this.prisma.employee.findMany({
        where: {
          companyId: user.companyId,
          isActive: true,
          ...(isPm ? { id: { in: Array.from(devIds) } } : {}),
        },
        select: { id: true, employeeCode: true, firstName: true, lastName: true },
        orderBy: { firstName: 'asc' },
      }),
    ]);

    return {
      isProjectManagerScope: isPm,
      projects: projects.map((p) => ({
        id: p.id,
        name: p.code ? `${p.code} — ${p.name}` : p.name,
      })),
      clients,
      teams,
      developers: developers.map((d) => ({
        id: d.id,
        name: `${d.firstName} ${d.lastName}`.trim(),
      })),
    };
  }

  async getOverview(user: AuthenticatedUser, query: ReportsOverviewQueryDto) {
    const isPm = this.isProjectManagerOnly(user.roleName);
    const today = getTodayUtcDate();
    const startBound = parseDateBound(query.startDate, false);
    const endBound = parseDateBound(query.endDate, true);
    const search = (query.search || '').trim().toLowerCase();

    const projectsRaw = await this.prisma.project.findMany({
      where: {
        companyId: user.companyId,
        isArchived: false,
        ...(isPm ? { managerId: user.id } : {}),
        ...(query.projectId && query.projectId !== 'all' ? { id: query.projectId } : {}),
        ...(query.clientId && query.clientId !== 'all' ? { clientId: query.clientId } : {}),
      },
      include: {
        client: { select: { id: true, name: true, status: true } },
        projectMembers: { select: { employeeId: true } },
        tasks: {
          select: {
            id: true,
            title: true,
            status: true,
            dueDate: true,
            startDate: true,
            createdAt: true,
            assignedEmployeeId: true,
            assignedEmployee: { select: { firstName: true, lastName: true } },
          },
        },
        ...(isPm
          ? {}
          : {
              clientPayments: {
                select: { amountReceived: true, status: true, paymentDate: true },
              },
              clientInvoices: {
                select: { totalAmount: true, status: true, issueDate: true },
              },
            }),
      },
      orderBy: { createdAt: 'desc' },
    });

    const selectedTeamName =
      query.teamId && query.teamId !== 'all'
        ? (
            await this.prisma.team.findFirst({
              where: {
                companyId: user.companyId,
                OR: [{ id: query.teamId }, { name: query.teamId }],
              },
              select: { name: true },
            })
          )?.name ?? query.teamId
        : null;

    const filteredProjects = projectsRaw.filter((p) => {
      if (selectedTeamName) {
        if (normalizeStatus(p.assignedTeam) !== normalizeStatus(selectedTeamName)) {
          return false;
        }
      }

      if (query.developerId && query.developerId !== 'all') {
        const hasDev =
          p.teamLeaderId === query.developerId ||
          p.projectMembers.some((m) => m.employeeId === query.developerId) ||
          p.tasks.some((t) => t.assignedEmployeeId === query.developerId);
        if (!hasDev) return false;
      }

      if (startBound || endBound) {
        const projStart = p.startDate ?? p.createdAt;
        const projEnd = p.deadline ?? p.createdAt;
        if (endBound && projStart.getTime() > endBound.getTime()) return false;
        if (startBound && projEnd.getTime() < startBound.getTime()) return false;
      }

      if (search) {
        const haystack = [
          p.code || '',
          p.name || '',
          p.client?.name || '',
          p.assignedTeam || '',
          p.category || '',
          ...(p.techStack || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }

      return true;
    });

    let activeProjects = 0;
    let completedProjects = 0;
    let delayedProjects = 0;
    let onHoldProjects = 0;
    const devIds = new Set<string>();
    const clientIds = new Set<string>();
    let activeTasks = 0;
    let overdueTasks = 0;

    for (const p of filteredProjects) {
      const cls = this.classifyProjectStatus(p.status, p.deadline, today);
      if (cls === 'Active') activeProjects++;
      else if (cls === 'Completed') completedProjects++;
      else if (cls === 'Delayed') delayedProjects++;
      else onHoldProjects++;

      if (p.clientId) clientIds.add(p.clientId);
      if (p.teamLeaderId) devIds.add(p.teamLeaderId);
      p.projectMembers.forEach((m) => devIds.add(m.employeeId));

      for (const t of p.tasks) {
        if (query.developerId && query.developerId !== 'all' && t.assignedEmployeeId !== query.developerId) {
          continue;
        }
        if (t.assignedEmployeeId) devIds.add(t.assignedEmployeeId);

        const taskDate = t.dueDate ?? t.startDate ?? t.createdAt;
        if (startBound && taskDate.getTime() < startBound.getTime()) continue;
        if (endBound && taskDate.getTime() > endBound.getTime()) continue;

        const tCls = this.classifyTaskStatus(t.status, t.dueDate, today);
        if (tCls === 'Active') activeTasks++;
        else if (tCls === 'Overdue') overdueTasks++;
      }
    }

    const totalProjects = filteredProjects.length;
    const completionRate =
      totalProjects > 0 ? Math.round((completedProjects / totalProjects) * 100) : 0;

    const clientsInScope = await this.prisma.client.findMany({
      where: {
        companyId: user.companyId,
        ...(isPm ||
        (query.projectId && query.projectId !== 'all') ||
        (query.teamId && query.teamId !== 'all') ||
        (query.developerId && query.developerId !== 'all')
          ? { id: { in: Array.from(clientIds) } }
          : query.clientId && query.clientId !== 'all'
            ? { id: query.clientId }
            : {}),
      },
      select: { id: true, status: true, name: true },
    });

    const filteredClients = search
      ? clientsInScope.filter((c) => c.name.toLowerCase().includes(search))
      : clientsInScope;
    const totalClients = filteredClients.length;
    const activeClients = filteredClients.filter(
      (c) => normalizeStatus(c.status) === 'active',
    ).length;

    const developerScopeIds =
      query.developerId && query.developerId !== 'all'
        ? [query.developerId]
        : Array.from(devIds);

    const developersInScope = await this.prisma.employee.findMany({
      where: {
        companyId: user.companyId,
        isActive: true,
        ...(isPm ||
        (query.projectId && query.projectId !== 'all') ||
        (query.clientId && query.clientId !== 'all') ||
        (query.developerId && query.developerId !== 'all')
          ? { id: { in: developerScopeIds } }
          : query.teamId && query.teamId !== 'all'
            ? { teamId: query.teamId }
            : {}),
      },
      select: { id: true },
    });
    const totalDevelopers = developersInScope.length;

    const allocations = await this.prisma.resourceAllocation.findMany({
      where: {
        companyId: user.companyId,
        projectId: { in: filteredProjects.map((p) => p.id) },
        ...(developerScopeIds.length > 0 && query.developerId && query.developerId !== 'all'
          ? { employeeId: query.developerId }
          : {}),
        ...(startBound ? { endDate: { gte: startBound } } : {}),
        ...(endBound ? { startDate: { lte: endBound } } : {}),
      },
      select: { allocationPercentage: true },
    });

    const utilization =
      allocations.length > 0
        ? Math.round(
            allocations.reduce((s, a) => s + Number(a.allocationPercentage || 0), 0) /
              allocations.length,
          )
        : null;

    let totalRevenue: number | null = null;
    let valueVsCollectedChart: Array<{
      name: string;
      projectValue: number;
      collectedPayments: number;
    }> = [];

    if (!isPm) {
      let revenueSum = 0;
      valueVsCollectedChart = filteredProjects.map((p: any) => {
        const payments = Array.isArray(p.clientPayments) ? p.clientPayments : [];
        const collected = payments
          .filter((pay: any) => {
            if (normalizeStatus(pay.status) === 'cancelled') return false;
            if (startBound && pay.paymentDate.getTime() < startBound.getTime()) return false;
            if (endBound && pay.paymentDate.getTime() > endBound.getTime()) return false;
            return true;
          })
          .reduce((sum: number, pay: any) => sum + Number(pay.amountReceived || 0), 0);
        revenueSum += collected;
        return {
          name: p.code ? `${p.code}` : p.name.split(' ').slice(0, 2).join(' '),
          projectValue: Number((Number(p.projectValue || 0) / 100000).toFixed(2)),
          collectedPayments: Number((collected / 100000).toFixed(2)),
        };
      });
      totalRevenue = Number(revenueSum.toFixed(2));
    }

    const projectStatusPie = [
      { name: 'Active', value: activeProjects },
      { name: 'Completed', value: completedProjects },
      { name: 'Delayed', value: delayedProjects },
      { name: 'On Hold', value: onHoldProjects },
    ].filter((entry) => entry.value > 0);

    const exportRows = filteredProjects.map((p: any) => {
      const cls = this.classifyProjectStatus(p.status, p.deadline, today);
      const base: Record<string, unknown> = {
        ProjectCode: p.code || '—',
        ProjectName: p.name,
        Client: p.client?.name || '—',
        Team: p.assignedTeam || '—',
        Status: cls,
        Deadline: p.deadline ? p.deadline.toISOString().slice(0, 10) : '—',
      };
      if (!isPm) {
        const collected = (Array.isArray(p.clientPayments) ? p.clientPayments : [])
          .filter((pay: any) => {
            if (normalizeStatus(pay.status) === 'cancelled') return false;
            if (startBound && pay.paymentDate.getTime() < startBound.getTime()) return false;
            if (endBound && pay.paymentDate.getTime() > endBound.getTime()) return false;
            return true;
          })
          .reduce((sum: number, pay: any) => sum + Number(pay.amountReceived || 0), 0);
        base.ProjectValueINR = Number(p.projectValue || 0);
        base.CollectedPaymentsINR = Number(collected.toFixed(2));
      }
      return base;
    });

    return {
      isProjectManagerScope: isPm,
      kpis: {
        totalProjects,
        activeProjects,
        completedProjects,
        delayedProjects,
        totalClients,
        activeClients,
        totalDevelopers,
        activeTasks,
        overdueTasks,
        totalRevenue,
        profitability: null,
        utilization,
        completionRate,
      },
      projectStatusPie,
      valueVsCollectedChart,
      exportRows,
    };
  }

  private async getFilteredProjectsWithDetails(
    user: AuthenticatedUser,
    query: ReportsOverviewQueryDto,
    includeMilestones = false,
  ) {
    const isPm = this.isProjectManagerOnly(user.roleName);
    const startBound = parseDateBound(query.startDate, false);
    const endBound = parseDateBound(query.endDate, true);
    const search = (query.search || '').trim().toLowerCase();

    const selectedTeamName =
      query.teamId && query.teamId !== 'all'
        ? (
            await this.prisma.team.findFirst({
              where: {
                companyId: user.companyId,
                OR: [{ id: query.teamId }, { name: query.teamId }],
              },
              select: { name: true },
            })
          )?.name ?? query.teamId
        : null;

    const projectsRaw = await this.prisma.project.findMany({
      where: {
        companyId: user.companyId,
        isArchived: false,
        ...(isPm ? { managerId: user.id } : {}),
        ...(query.projectId && query.projectId !== 'all' ? { id: query.projectId } : {}),
        ...(query.clientId && query.clientId !== 'all' ? { clientId: query.clientId } : {}),
      },
      include: {
        client: { select: { id: true, name: true, status: true } },
        projectMembers: { select: { employeeId: true } },
        tasks: {
          select: {
            id: true,
            title: true,
            priority: true,
            dueDate: true,
            startDate: true,
            createdAt: true,
            estimatedHours: true,
            assignedEmployeeId: true,
            assignedEmployee: { select: { firstName: true, lastName: true } },
            status: true,
          },
        },
        ...(includeMilestones
          ? { milestones: { select: { id: true, status: true } } }
          : {}),
        ...(isPm
          ? {}
          : {
              clientPayments: {
                select: { amountReceived: true, status: true, paymentDate: true },
              },
              clientInvoices: {
                select: { totalAmount: true, status: true, issueDate: true },
              },
            }),
      },
      orderBy: { createdAt: 'desc' },
    });

    const filteredProjects = projectsRaw.filter((p) => {
      if (selectedTeamName) {
        if (normalizeStatus(p.assignedTeam) !== normalizeStatus(selectedTeamName)) {
          return false;
        }
      }

      if (query.developerId && query.developerId !== 'all') {
        const hasDev =
          p.teamLeaderId === query.developerId ||
          p.projectMembers.some((m) => m.employeeId === query.developerId) ||
          p.tasks.some((t) => t.assignedEmployeeId === query.developerId);
        if (!hasDev) return false;
      }

      if (startBound || endBound) {
        const projStart = p.startDate ?? p.createdAt;
        const projEnd = p.deadline ?? p.createdAt;
        if (endBound && projStart.getTime() > endBound.getTime()) return false;
        if (startBound && projEnd.getTime() < startBound.getTime()) return false;
      }

      if (search) {
        const haystack = [
          p.code || '',
          p.name || '',
          p.client?.name || '',
          p.assignedTeam || '',
          p.category || '',
          ...(p.techStack || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }

      return true;
    });

    return { isPm, startBound, endBound, filteredProjects };
  }

  async getProjectReports(user: AuthenticatedUser, query: ReportsOverviewQueryDto) {
    const today = getTodayUtcDate();
    const { isPm, startBound, endBound, filteredProjects } =
      await this.getFilteredProjectsWithDetails(user, query, true);

    const items = filteredProjects.map((p: any) => {
      const cls = this.classifyProjectStatus(p.status, p.deadline, today);
      const milestones = Array.isArray(p.milestones) ? p.milestones : [];
      const milestonesTotal = milestones.length;
      const milestonesDone = milestones.filter((m: any) => {
        const s = normalizeStatus(m.status);
        return s === 'completed' || s === 'done';
      }).length;

      const tasks = Array.isArray(p.tasks) ? p.tasks : [];
      const tasksTotal = tasks.length;
      const tasksDone = tasks.filter(
        (t: any) => this.classifyTaskStatus(t.status) === 'Completed',
      ).length;

      const progress =
        milestonesTotal > 0
          ? Math.round((milestonesDone / milestonesTotal) * 100)
          : tasksTotal > 0
            ? Math.round((tasksDone / tasksTotal) * 100)
            : null;

      const delayDays =
        cls === 'Delayed' && p.deadline
          ? Math.max(1, Math.floor((today.getTime() - p.deadline.getTime()) / 86400000))
          : 0;

      let projectValue: number | null = null;
      let collectedPayments: number | null = null;
      if (!isPm) {
        projectValue = Number(p.projectValue || 0);
        const payments = Array.isArray(p.clientPayments) ? p.clientPayments : [];
        collectedPayments = Number(
          payments
            .filter((pay: any) => {
              if (normalizeStatus(pay.status) === 'cancelled') return false;
              if (startBound && pay.paymentDate.getTime() < startBound.getTime()) return false;
              if (endBound && pay.paymentDate.getTime() > endBound.getTime()) return false;
              return true;
            })
            .reduce((sum: number, pay: any) => sum + Number(pay.amountReceived || 0), 0)
            .toFixed(2),
        );
      }

      return {
        id: p.id,
        code: p.code || '—',
        name: p.name,
        clientName: p.client?.name || '—',
        team: p.assignedTeam || '—',
        status: cls,
        progress,
        milestonesDone,
        milestonesTotal,
        delayDays,
        budget: null,
        actualCost: null,
        projectValue,
        collectedPayments,
      };
    });

    const valueVsCollectedChart = isPm
      ? []
      : items.map((item) => ({
          name: item.code !== '—' ? item.code : item.name.split(' ').slice(0, 2).join(' '),
          projectValue: Number(((item.projectValue ?? 0) / 100000).toFixed(2)),
          collectedPayments: Number(((item.collectedPayments ?? 0) / 100000).toFixed(2)),
        }));

    const exportRows = items.map((item) => {
      const row: Record<string, unknown> = {
        ProjectCode: item.code,
        Project: item.name,
        Client: item.clientName,
        Team: item.team,
        Status: item.status,
        ProgressPct: item.progress === null ? 'No data' : `${item.progress}%`,
        Milestones: `${item.milestonesDone} / ${item.milestonesTotal}`,
        DelayDays: item.delayDays,
      };
      if (!isPm) {
        row.ProjectValueINR = item.projectValue ?? 0;
        row.CollectedPaymentsINR = item.collectedPayments ?? 0;
      }
      return row;
    });

    return {
      isProjectManagerScope: isPm,
      items,
      valueVsCollectedChart,
      exportRows,
    };
  }

  async getClientReports(user: AuthenticatedUser, query: ReportsOverviewQueryDto) {
    const { isPm, startBound, endBound, filteredProjects } =
      await this.getFilteredProjectsWithDetails(user, query, false);
    const search = (query.search || '').trim().toLowerCase();

    const projectClientIds = Array.from(
      new Set(
        filteredProjects
          .map((p: any) => p.clientId)
          .filter((id: string | null): id is string => Boolean(id)),
      ),
    );

    const hasNarrowingFilter = Boolean(
      isPm ||
        (query.projectId && query.projectId !== 'all') ||
        (query.teamId && query.teamId !== 'all') ||
        (query.developerId && query.developerId !== 'all'),
    );

    const clientsRaw = await this.prisma.client.findMany({
      where: {
        companyId: user.companyId,
        ...(hasNarrowingFilter
          ? { id: { in: projectClientIds } }
          : query.clientId && query.clientId !== 'all'
            ? { id: query.clientId }
            : {}),
      },
      select: { id: true, name: true, status: true },
      orderBy: { name: 'asc' },
    });

    const filteredClients = search
      ? clientsRaw.filter(
          (c) =>
            c.name.toLowerCase().includes(search) ||
            projectClientIds.includes(c.id),
        )
      : clientsRaw;

    const items = filteredClients.map((c) => {
      const clientProjects = filteredProjects.filter((p: any) => p.clientId === c.id);
      let projectValue: number | null = null;
      let collectedAmount: number | null = null;
      let outstandingAmount: number | null = null;

      if (!isPm) {
        const valSum = clientProjects.reduce(
          (sum: number, p: any) => sum + Number(p.projectValue || 0),
          0,
        );
        const paidSum = clientProjects.reduce((sum: number, p: any) => {
          const payments = Array.isArray(p.clientPayments) ? p.clientPayments : [];
          const pPaid = payments
            .filter((pay: any) => {
              if (normalizeStatus(pay.status) === 'cancelled') return false;
              if (startBound && pay.paymentDate.getTime() < startBound.getTime()) return false;
              if (endBound && pay.paymentDate.getTime() > endBound.getTime()) return false;
              return true;
            })
            .reduce((s: number, pay: any) => s + Number(pay.amountReceived || 0), 0);
          return sum + pPaid;
        }, 0);
        projectValue = Number(valSum.toFixed(2));
        collectedAmount = Number(paidSum.toFixed(2));
        outstandingAmount = Number(Math.max(0, valSum - paidSum).toFixed(2));
      }

      return {
        id: c.id,
        name: c.name,
        industry: '—',
        status: c.status || 'Active',
        projectsCount: clientProjects.length,
        projectValue,
        collectedAmount,
        outstandingAmount,
      };
    });

    const valueVsCollectedChart = isPm
      ? []
      : items.map((c) => ({
          name: c.name.split(' ')[0],
          projectValue: Number(((c.projectValue ?? 0) / 100000).toFixed(2)),
          collectedPayments: Number(((c.collectedAmount ?? 0) / 100000).toFixed(2)),
        }));

    const exportRows = items.map((c) => {
      const row: Record<string, unknown> = {
        Client: c.name,
        Industry: c.industry,
        Status: c.status,
        Projects: c.projectsCount,
      };
      if (!isPm) {
        row.ProjectValueINR = c.projectValue ?? 0;
        row.CollectedPaymentsINR = c.collectedAmount ?? 0;
        row.OutstandingINR = c.outstandingAmount ?? 0;
      }
      return row;
    });

    return {
      isProjectManagerScope: isPm,
      items,
      valueVsCollectedChart,
      exportRows,
    };
  }

  async getDeveloperReports(user: AuthenticatedUser, query: ReportsOverviewQueryDto) {
    const { isPm, startBound, endBound, filteredProjects } =
      await this.getFilteredProjectsWithDetails(user, query, false);
    const search = (query.search || '').trim().toLowerCase();

    const devIds = new Set<string>();
    const tasksByDev = new Map<string, { assigned: number; completed: number }>();

    for (const p of filteredProjects as any[]) {
      if (p.teamLeaderId) devIds.add(p.teamLeaderId);
      p.projectMembers.forEach((m: any) => devIds.add(m.employeeId));
      for (const t of p.tasks) {
        if (!t.assignedEmployeeId) continue;
        devIds.add(t.assignedEmployeeId);
        const taskDate = t.dueDate ?? t.startDate ?? t.createdAt;
        if (startBound && taskDate.getTime() < startBound.getTime()) continue;
        if (endBound && taskDate.getTime() > endBound.getTime()) continue;

        const cur = tasksByDev.get(t.assignedEmployeeId) || { assigned: 0, completed: 0 };
        cur.assigned += 1;
        if (this.classifyTaskStatus(t.status) === 'Completed') {
          cur.completed += 1;
        }
        tasksByDev.set(t.assignedEmployeeId, cur);
      }
    }

    const hasNarrowingFilter = Boolean(
      isPm ||
        (query.projectId && query.projectId !== 'all') ||
        (query.clientId && query.clientId !== 'all') ||
        (query.teamId && query.teamId !== 'all') ||
        (query.developerId && query.developerId !== 'all'),
    );

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId: user.companyId,
        isActive: true,
        ...(query.developerId && query.developerId !== 'all'
          ? { id: query.developerId }
          : hasNarrowingFilter
            ? { id: { in: Array.from(devIds) } }
            : {}),
      },
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        team: { select: { name: true } },
        department: { select: { name: true } },
        designation: { select: { name: true } },
      },
      orderBy: { firstName: 'asc' },
    });

    const filteredEmployees = search
      ? employees.filter((e) => {
          const fullName = `${e.firstName} ${e.lastName}`.trim().toLowerCase();
          const teamName = (e.team?.name || e.department?.name || '').toLowerCase();
          const roleName = (e.designation?.name || '').toLowerCase();
          return (
            fullName.includes(search) ||
            teamName.includes(search) ||
            roleName.includes(search) ||
            devIds.has(e.id)
          );
        })
      : employees;

    const allocations = await this.prisma.resourceAllocation.findMany({
      where: {
        companyId: user.companyId,
        projectId: { in: filteredProjects.map((p: any) => p.id) },
        employeeId: { in: filteredEmployees.map((e) => e.id) },
        status: 'Active',
        ...(startBound ? { endDate: { gte: startBound } } : {}),
        ...(endBound ? { startDate: { lte: endBound } } : {}),
      },
      select: { employeeId: true, allocationPercentage: true },
    });

    const allocByEmp = new Map<string, number>();
    for (const a of allocations) {
      allocByEmp.set(
        a.employeeId,
        (allocByEmp.get(a.employeeId) ?? 0) + Number(a.allocationPercentage || 0),
      );
    }

    const items = filteredEmployees.map((e) => {
      const stats = tasksByDev.get(e.id) || { assigned: 0, completed: 0 };
      const utilization = allocByEmp.has(e.id) ? allocByEmp.get(e.id)! : null;
      return {
        id: e.id,
        employeeCode: e.employeeCode,
        name: `${e.firstName} ${e.lastName}`.trim(),
        team: e.team?.name || e.department?.name || '—',
        role: e.designation?.name || 'Employee',
        tasksAssigned: stats.assigned,
        tasksCompleted: stats.completed,
        onTimeRate: null,
        utilization,
      };
    });

    const productivityChart = items.map((d) => ({
      name: d.name.split(' ')[0],
      Completed: d.tasksCompleted,
      Assigned: d.tasksAssigned,
    }));

    const exportRows = items.map((d) => ({
      EmployeeCode: d.employeeCode,
      Developer: d.name,
      Team: d.team,
      Role: d.role,
      TasksCompleted: d.tasksCompleted,
      TasksAssigned: d.tasksAssigned,
      OnTimeRate: 'No data',
      UtilizationPct: d.utilization === null ? 'No data' : `${d.utilization}%`,
    }));

    return {
      isProjectManagerScope: isPm,
      items,
      productivityChart,
      exportRows,
    };
  }

  async getTaskReports(user: AuthenticatedUser, query: ReportsOverviewQueryDto) {
    const today = getTodayUtcDate();
    const { isPm, startBound, endBound, filteredProjects } =
      await this.getFilteredProjectsWithDetails(user, query, false);
    const search = (query.search || '').trim().toLowerCase();

    const items: Array<{
      id: string;
      title: string;
      projectName: string;
      developerName: string;
      priority: string;
      status: string;
      estimatedHours: number | null;
      loggedHours: number | null;
      dueDate: string;
    }> = [];

    for (const p of filteredProjects as any[]) {
      for (const t of p.tasks) {
        if (
          query.developerId &&
          query.developerId !== 'all' &&
          t.assignedEmployeeId !== query.developerId
        ) {
          continue;
        }
        const taskDate = t.dueDate ?? t.startDate ?? t.createdAt;
        if (startBound && taskDate.getTime() < startBound.getTime()) continue;
        if (endBound && taskDate.getTime() > endBound.getTime()) continue;

        const devName = t.assignedEmployee
          ? `${t.assignedEmployee.firstName} ${t.assignedEmployee.lastName}`.trim()
          : 'Unassigned';

        if (search) {
          const hay = [t.title || '', p.name || '', devName, t.priority || '', t.status || '']
            .join(' ')
            .toLowerCase();
          if (!hay.includes(search)) continue;
        }

        const classified = this.classifyTaskStatus(t.status, t.dueDate, today);
        items.push({
          id: t.id,
          title: t.title,
          projectName: p.name,
          developerName: devName,
          priority: t.priority || 'Medium',
          status: classified === 'Overdue' ? 'Overdue' : classified === 'Completed' ? 'Completed' : t.status || 'To Do',
          estimatedHours: t.estimatedHours ?? null,
          loggedHours: null,
          dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : '—',
        });
      }
    }

    const exportRows = items.map((t) => ({
      Task: t.title,
      Project: t.projectName,
      Developer: t.developerName,
      Priority: t.priority,
      Status: t.status,
      EstimatedHours: t.estimatedHours === null ? 'No data' : `${t.estimatedHours}h`,
      LoggedHours: 'No data',
      DueDate: t.dueDate,
    }));

    return {
      isProjectManagerScope: isPm,
      items,
      exportRows,
    };
  }

  async getFinancialReports(user: AuthenticatedUser, query: ReportsOverviewQueryDto) {
    if (this.isProjectManagerOnly(user.roleName)) {
      throw new ForbiddenException('Project Managers cannot access company financial reports');
    }

    const { startBound, endBound, filteredProjects } =
      await this.getFilteredProjectsWithDetails(user, query, false);

    let totalRevenue = 0;
    let totalInvoiced = 0;

    const items = filteredProjects.map((p: any) => {
      const payments = Array.isArray(p.clientPayments) ? p.clientPayments : [];
      const invoices = Array.isArray(p.clientInvoices) ? p.clientInvoices : [];

      const collected = payments
        .filter((pay: any) => {
          if (normalizeStatus(pay.status) === 'cancelled') return false;
          if (startBound && pay.paymentDate.getTime() < startBound.getTime()) return false;
          if (endBound && pay.paymentDate.getTime() > endBound.getTime()) return false;
          return true;
        })
        .reduce((sum: number, pay: any) => sum + Number(pay.amountReceived || 0), 0);

      const invoiced = invoices
        .filter((inv: any) => {
          const st = normalizeStatus(inv.status);
          if (st === 'draft' || st === 'cancelled') return false;
          if (startBound && inv.issueDate.getTime() < startBound.getTime()) return false;
          if (endBound && inv.issueDate.getTime() > endBound.getTime()) return false;
          return true;
        })
        .reduce((sum: number, inv: any) => sum + Number(inv.totalAmount || 0), 0);

      totalRevenue += collected;
      totalInvoiced += invoiced;

      const outstanding = Math.max(0, invoiced - collected);

      return {
        id: p.id,
        name: p.name,
        clientName: p.client?.name || '—',
        projectValue: Number(p.projectValue || 0),
        invoiced: Number(invoiced.toFixed(2)),
        collected: Number(collected.toFixed(2)),
        outstanding: Number(outstanding.toFixed(2)),
        cost: null,
        profit: null,
      };
    });

    const outstandingPayments = Math.max(0, totalInvoiced - totalRevenue);

    const exportRows = items.map((r) => ({
      Project: r.name,
      Client: r.clientName,
      ProjectValueINR: r.projectValue,
      InvoicedINR: r.invoiced,
      CollectedINR: r.collected,
      OutstandingINR: r.outstanding,
      Cost: 'No data',
      Profit: 'No data',
    }));

    return {
      isProjectManagerScope: false,
      summary: {
        totalRevenue: Number(totalRevenue.toFixed(2)),
        totalProjectCost: null,
        netProfit: null,
        outstandingPayments: Number(outstandingPayments.toFixed(2)),
      },
      items,
      exportRows,
    };
  }

  async getResourceReports(user: AuthenticatedUser, query: ReportsOverviewQueryDto) {
    const { isPm, startBound, endBound, filteredProjects } =
      await this.getFilteredProjectsWithDetails(user, query, false);
    const search = (query.search || '').trim().toLowerCase();

    const devIds = new Set<string>();
    for (const p of filteredProjects as any[]) {
      if (p.teamLeaderId) devIds.add(p.teamLeaderId);
      p.projectMembers.forEach((m: any) => devIds.add(m.employeeId));
      p.tasks.forEach((t: any) => {
        if (t.assignedEmployeeId) devIds.add(t.assignedEmployeeId);
      });
    }

    const hasNarrowingFilter = Boolean(
      isPm ||
        (query.projectId && query.projectId !== 'all') ||
        (query.clientId && query.clientId !== 'all') ||
        (query.teamId && query.teamId !== 'all') ||
        (query.developerId && query.developerId !== 'all'),
    );

    const employees = await this.prisma.employee.findMany({
      where: {
        companyId: user.companyId,
        isActive: true,
        ...(query.developerId && query.developerId !== 'all'
          ? { id: query.developerId }
          : hasNarrowingFilter
            ? { id: { in: Array.from(devIds) } }
            : {}),
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        team: { select: { name: true } },
        department: { select: { name: true } },
      },
      orderBy: { firstName: 'asc' },
    });

    const filteredEmployees = search
      ? employees.filter((e) => {
          const fullName = `${e.firstName} ${e.lastName}`.trim().toLowerCase();
          const teamName = (e.team?.name || e.department?.name || '').toLowerCase();
          return fullName.includes(search) || teamName.includes(search) || devIds.has(e.id);
        })
      : employees;

    const allocations = await this.prisma.resourceAllocation.findMany({
      where: {
        companyId: user.companyId,
        projectId: { in: filteredProjects.map((p: any) => p.id) },
        employeeId: { in: filteredEmployees.map((e) => e.id) },
        status: 'Active',
        ...(startBound ? { endDate: { gte: startBound } } : {}),
        ...(endBound ? { startDate: { lte: endBound } } : {}),
      },
      select: {
        employeeId: true,
        allocationPercentage: true,
        estimatedHours: true,
      },
    });

    const allocMap = new Map<string, { pct: number; hours: number }>();
    for (const a of allocations) {
      const cur = allocMap.get(a.employeeId) || { pct: 0, hours: 0 };
      cur.pct += Number(a.allocationPercentage || 0);
      cur.hours += Number(a.estimatedHours || 0);
      allocMap.set(a.employeeId, cur);
    }

    const items = filteredEmployees.map((e) => {
      const alloc = allocMap.get(e.id);
      const allocationPct = alloc ? alloc.pct : null;
      const allocatedHours = alloc ? alloc.hours : null;
      const status =
        allocationPct === null
          ? 'No data'
          : allocationPct > 100
            ? `Overallocated (${allocationPct}%)`
            : allocationPct < 70
              ? `Underutilized (${allocationPct}%)`
              : `Optimal (${allocationPct}%)`;
      return {
        id: e.id,
        name: `${e.firstName} ${e.lastName}`.trim(),
        team: e.team?.name || e.department?.name || '—',
        capacityHours: null,
        allocatedHours,
        allocationPct,
        status,
      };
    });

    const exportRows = items.map((r) => ({
      Developer: r.name,
      Team: r.team,
      AllocatedHours: r.allocatedHours === null ? 'No data' : r.allocatedHours,
      AllocationPct: r.allocationPct === null ? 'No data' : `${r.allocationPct}%`,
      Status: r.status,
    }));

    return {
      isProjectManagerScope: isPm,
      items,
      exportRows,
    };
  }

  async getItOpsReports(user: AuthenticatedUser, query: ReportsOverviewQueryDto) {
    const { isPm, filteredProjects } =
      await this.getFilteredProjectsWithDetails(user, query, false);

    const techSet = new Set<string>();
    for (const p of filteredProjects as any[]) {
      if (Array.isArray(p.techStack)) {
        p.techStack.forEach((t: string) => {
          if (t?.trim()) techSet.add(t.trim());
        });
      }
    }

    const techStacks = Array.from(techSet).sort();

    return {
      isProjectManagerScope: isPm,
      summary: {
        openBugs: null,
        bugResolutionRate: null,
        activeTechStacksCount: techStacks.length,
        techStacks,
      },
      bugs: [],
      exportRows: techStacks.map((tech) => ({ TechStack: tech })),
    };
  }

  async getCustomReports(
    user: AuthenticatedUser,
    query: ReportsOverviewQueryDto & { category?: string; status?: string },
  ) {
    const category = query.category || 'projects';
    const statusFilter = query.status && query.status !== 'all' ? normalizeStatus(query.status) : null;

    if (category === 'tasks') {
      const data = await this.getTaskReports(user, query);
      const filtered = statusFilter
        ? data.items.filter((t) => normalizeStatus(t.status) === statusFilter)
        : data.items;
      return {
        isProjectManagerScope: data.isProjectManagerScope,
        rows: filtered.map((t) => ({
          ID: t.id.slice(0, 8).toUpperCase(),
          Title: t.title,
          Project: t.projectName,
          Developer: t.developerName,
          Status: t.status,
          Priority: t.priority,
          DueDate: t.dueDate,
        })),
      };
    }

    if (category === 'developers') {
      const data = await this.getDeveloperReports(user, query);
      return {
        isProjectManagerScope: data.isProjectManagerScope,
        rows: data.items.map((d) => ({
          ID: d.employeeCode,
          Developer: d.name,
          Team: d.team,
          Role: d.role,
          TasksCompleted: d.tasksCompleted,
          TasksAssigned: d.tasksAssigned,
          UtilizationPct: d.utilization === null ? 'No data' : `${d.utilization}%`,
        })),
      };
    }

    const data = await this.getProjectReports(user, query);
    const filtered = statusFilter
      ? data.items.filter((p) => normalizeStatus(p.status) === statusFilter)
      : data.items;

    return {
      isProjectManagerScope: data.isProjectManagerScope,
      rows: filtered.map((p) => {
        const row: Record<string, unknown> = {
          ID: p.code,
          Project: p.name,
          Client: p.clientName,
          Team: p.team,
          Status: p.status,
          ProgressPct: p.progress === null ? 'No data' : `${p.progress}%`,
        };
        if (!data.isProjectManagerScope) {
          row.ProjectValueINR = p.projectValue ?? 0;
          row.CollectedPaymentsINR = p.collectedPayments ?? 0;
        }
        return row;
      }),
    };
  }
}
