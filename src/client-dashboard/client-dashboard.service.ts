import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ClientDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(companyId: string) {
    const [
      totalClients,
      activeClients,
      totalProjects,
      statusGroups,
      recentProjectsRaw,
      topClientsRaw,
    ] = await Promise.all([
      this.prisma.client.count({ where: { companyId } }),
      this.prisma.client.count({
        where: { companyId, status: 'Active', isActive: true },
      }),
      this.prisma.project.count({ where: { companyId } }),
      this.prisma.project.groupBy({
        by: ['status'],
        where: { companyId },
        _count: { _all: true },
      }),
      this.prisma.project.findMany({
        where: { companyId },
        include: { client: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.client.findMany({
        where: { companyId },
        include: { _count: { select: { projects: true } } },
        orderBy: { projects: { _count: 'desc' } },
        take: 5,
      }),
    ]);

    const projectsByStatus = statusGroups.map((g) => ({
      status: g.status,
      count: g._count._all,
    }));

    const activeProjects = statusGroups
      .filter((g) => ['Active', 'In Progress'].includes(g.status))
      .reduce((sum, g) => sum + g._count._all, 0);

    const completedProjects = statusGroups
      .filter((g) => g.status === 'Completed')
      .reduce((sum, g) => sum + g._count._all, 0);

    const recentProjects = recentProjectsRaw.map((p) => ({
      id: p.id,
      projectCode: p.code ?? p.id,
      projectName: p.name,
      clientId: p.client?.id ?? null,
      clientName: p.client?.name ?? 'Unassigned',
      startDate: p.startDate ? p.startDate.toISOString().split('T')[0] : null,
      deadline: p.deadline ? p.deadline.toISOString().split('T')[0] : null,
      projectStatus: p.status,
      projectValue: 0,
    }));

    const topClients = topClientsRaw.map((c) => ({
      clientId: c.id,
      clientName: c.name,
      projectsCount: c._count.projects,
      totalValue: 0,
    }));

    const monthlyMap = new Map<string, number>();
    for (const p of recentProjects) {
      const dt = p.startDate ? new Date(p.startDate) : new Date();
      const key = dt.toLocaleString('en-US', { month: 'short', year: 'numeric' });
      monthlyMap.set(key, (monthlyMap.get(key) ?? 0) + Number(p.projectValue ?? 0));
    }
    const monthlyProjectValues = Array.from(monthlyMap.entries()).map(([month, value]) => ({
      month,
      value,
    }));

    return {
      totalClients,
      activeClients,
      totalProjects,
      activeProjects,
      completedProjects,
      totalReceived: 0,
      outstandingAmount: 0,
      collectionPct: 0,
      recentProjects,
      topClients,
      monthlyProjectValues,
      projectsByStatus,
      pendingBalances: [],
    };
  }
}
