import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ClientReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async getReport(companyId: string) {
    const [clients, projects, invoices, payments] = await Promise.all([
      this.prisma.client.findMany({
        where: { companyId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.project.findMany({
        where: { companyId },
        select: {
          id: true,
          clientId: true,
          name: true,
          projectValue: true,
          isArchived: true,
          status: true,
        },
      }),
      this.prisma.clientInvoice.findMany({
        where: { companyId, status: { not: 'Cancelled' } },
        select: { clientId: true, projectId: true, totalAmount: true },
      }),
      this.prisma.clientPayment.findMany({
        where: { companyId, status: { not: 'Cancelled' } },
        select: { clientId: true, projectId: true, amountReceived: true },
      }),
    ]);

    const rows = clients.map((c) => {
      const clientProjects = projects.filter((p) => p.clientId === c.id);
      const projectValue = clientProjects.reduce(
        (s, p) => s + Number(p.projectValue ?? 0),
        0,
      );
      const invoicedAmount = invoices
        .filter((inv) => inv.clientId === c.id)
        .reduce((s, inv) => s + Number(inv.totalAmount ?? 0), 0);
      const paidAmount = payments
        .filter((pay) => pay.clientId === c.id)
        .reduce((s, pay) => s + Number(pay.amountReceived ?? 0), 0);
      const pendingAmount = Math.max(0, projectValue - paidAmount);

      return {
        clientId: c.id,
        clientName: c.name,
        projectsCount: clientProjects.length,
        archivedProjectsCount: clientProjects.filter((p) => p.isArchived).length,
        projectValue,
        invoicedAmount,
        paidAmount,
        pendingAmount,
      };
    });

    const summary = {
      totalClients: rows.length,
      totalProjectValue: rows.reduce((s, r) => s + r.projectValue, 0),
      totalInvoiced: rows.reduce((s, r) => s + r.invoicedAmount, 0),
      totalPaid: rows.reduce((s, r) => s + r.paidAmount, 0),
      totalPending: rows.reduce((s, r) => s + r.pendingAmount, 0),
    };

    return { summary, rows };
  }
}
