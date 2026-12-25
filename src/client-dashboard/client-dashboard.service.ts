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
      allProjectsForFinance,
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
        where: { companyId, isArchived: false },
        include: { client: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.client.findMany({
        where: { companyId },
        include: {
          _count: { select: { projects: true } },
          projects: {
            where: { isArchived: false },
            select: { projectValue: true },
          },
        },
        orderBy: { projects: { _count: 'desc' } },
        take: 5,
      }),
      this.prisma.project.findMany({
        where: { companyId, isArchived: false },
        select: {
          id: true,
          name: true,
          projectValue: true,
          startDate: true,
          client: { select: { id: true, name: true } },
          clientPayments: {
            where: { status: { not: 'Cancelled' } },
            select: { amountReceived: true },
          },
          clientInvoices: {
            where: { status: { not: 'Cancelled' } },
            select: { id: true, dueDate: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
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
      projectValue: Number(p.projectValue ?? 0),
    }));

    const topClients = topClientsRaw.map((c) => ({
      clientId: c.id,
      clientName: c.name,
      projectsCount: c._count.projects,
      totalValue: c.projects.reduce(
        (sum, proj) => sum + Number(proj.projectValue ?? 0),
        0,
      ),
    }));

    const monthlyMap = new Map<string, number>();
    for (const p of allProjectsForFinance) {
      const dt = p.startDate ? new Date(p.startDate) : new Date();
      const key = dt.toLocaleString('en-US', { month: 'short', year: 'numeric' });
      monthlyMap.set(key, (monthlyMap.get(key) ?? 0) + Number(p.projectValue ?? 0));
    }
    const monthlyProjectValues = Array.from(monthlyMap.entries()).map(([month, value]) => ({
      month,
      value,
    }));

    let totalProjectValue = 0;
    let totalReceived = 0;
    const pendingBalances = allProjectsForFinance
      .map((p) => {
        const projectVal = Number(p.projectValue ?? 0);
        const paid = p.clientPayments.reduce(
          (s, pay) => s + Number(pay.amountReceived ?? 0),
          0,
        );
        totalProjectValue += projectVal;
        totalReceived += paid;
        const balance = Math.max(0, Number((projectVal - paid).toFixed(2)));
        const inv = p.clientInvoices[0];
        return {
          invoiceId: inv?.id ?? p.id,
          projectId: p.id,
          projectName: p.name,
          clientName: p.client?.name ?? 'Unassigned',
          invoiceAmount: projectVal,
          paidAmount: paid,
          outstandingAmount: balance,
          dueDate: inv?.dueDate ? inv.dueDate.toISOString().split('T')[0] : null,
          paymentStatus: paid > 0 ? 'Partially Paid' : 'Unpaid',
        };
      })
      .filter((item) => item.outstandingAmount > 0)
      .sort((a, b) => b.outstandingAmount - a.outstandingAmount);

    const outstandingAmount = Math.max(
      0,
      Number((totalProjectValue - totalReceived).toFixed(2)),
    );
    const collectionPct =
      totalProjectValue > 0
        ? Math.min(100, Math.round((totalReceived / totalProjectValue) * 100))
        : 0;

    return {
      totalClients,
      activeClients,
      totalProjects,
      activeProjects,
      completedProjects,
      totalReceived: Number(totalReceived.toFixed(2)),
      outstandingAmount,
      collectionPct,
      recentProjects,
      topClients,
      monthlyProjectValues,
      projectsByStatus,
      pendingBalances,
    };
  }
}
