import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateClientInvoiceDto } from './dto/client-invoice.dto';

@Injectable()
export class ClientInvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  private mapInvoice(row: any) {
    const totalAmount = Number(row.totalAmount ?? 0);
    const paidAmount = (row.payments ?? [])
      .filter((p: any) => p.status !== 'Cancelled')
      .reduce((sum: number, p: any) => sum + Number(p.amountReceived ?? 0), 0);
    const pendingAmount = Math.max(0, totalAmount - paidAmount);

    let computedStatus = 'Unpaid';
    if (row.status === 'Cancelled') {
      computedStatus = 'Cancelled';
    } else if (paidAmount >= totalAmount && totalAmount > 0) {
      computedStatus = 'Paid';
    } else if (paidAmount > 0) {
      computedStatus = 'Partially Paid';
    } else if (row.dueDate && new Date(row.dueDate) < new Date(new Date().toISOString().slice(0, 10))) {
      computedStatus = 'Overdue';
    }

    return {
      id: row.id,
      invoiceNumber: row.invoiceNumber,
      clientId: row.clientId,
      clientName: row.client?.name ?? '—',
      projectId: row.projectId,
      projectName: row.project?.name ?? '—',
      projectValue: Number(row.project?.projectValue ?? 0),
      issueDate: row.issueDate.toISOString().slice(0, 10),
      dueDate: row.dueDate.toISOString().slice(0, 10),
      subtotal: Number(row.subtotal),
      taxAmount: Number(row.taxAmount ?? 0),
      totalAmount,
      paidAmount,
      pendingAmount,
      status: computedStatus,
      recordStatus: row.status,
      cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
      notes: row.notes ?? '',
    };
  }

  async findAll(companyId: string) {
    const rows = await this.prisma.clientInvoice.findMany({
      where: { companyId },
      include: {
        client: { select: { name: true } },
        project: { select: { name: true, projectValue: true } },
        payments: { select: { amountReceived: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapInvoice(r));
  }

  async create(companyId: string, dto: CreateClientInvoiceDto) {
    const issueDate = new Date(dto.issueDate);
    const dueDate = new Date(dto.dueDate);
    if (dueDate < issueDate) {
      throw new BadRequestException('Due date must be on or after issue date');
    }

    const subtotal = Number(dto.subtotal);
    const taxAmount = Number(dto.taxAmount ?? 0);
    if (subtotal <= 0) {
      throw new BadRequestException('Subtotal must be greater than zero');
    }
    if (taxAmount < 0) {
      throw new BadRequestException('Tax amount cannot be negative');
    }
    const totalAmount = Number((subtotal + taxAmount).toFixed(2));

    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const lockedProjects = await tx.$queryRaw<
            Array<{
              id: string;
              clientId: string;
              companyId: string;
              projectValue: any;
            }>
          >`SELECT id, "clientId", "companyId", "projectValue" FROM projects WHERE id = ${dto.projectId} AND "companyId" = ${companyId} FOR UPDATE`;

          const project = lockedProjects[0];
          if (!project) {
            throw new NotFoundException('Project not found in this company');
          }
          if (project.clientId !== dto.clientId) {
            throw new BadRequestException(
              'Selected project does not belong to the selected client',
            );
          }

          const projectValue = Number(project.projectValue ?? 0);
          if (projectValue <= 0) {
            throw new BadRequestException(
              'Project value is not set or is 0',
            );
          }

          const agg = await tx.clientInvoice.aggregate({
            where: {
              companyId,
              projectId: dto.projectId,
              status: { not: 'Cancelled' },
            },
            _sum: { totalAmount: true },
          });

          const existingInvoiced = Number(agg._sum.totalAmount ?? 0);
          if (existingInvoiced + totalAmount > projectValue) {
            const remaining = Math.max(0, projectValue - existingInvoiced);
            throw new BadRequestException(
              `Invoice total exceeds remaining project value (₹${remaining.toLocaleString('en-IN')})`,
            );
          }

          const count = await tx.clientInvoice.count({ where: { companyId } });
          const invoiceNumber = `INV-${String(count + 1 + attempt).padStart(4, '0')}`;

          const created = await tx.clientInvoice.create({
            data: {
              invoiceNumber,
              companyId,
              clientId: dto.clientId,
              projectId: dto.projectId,
              issueDate,
              dueDate,
              subtotal,
              taxAmount,
              totalAmount,
              status: 'Active',
              notes: dto.notes ?? null,
            },
            include: {
              client: { select: { name: true } },
              project: { select: { name: true, projectValue: true } },
              payments: { select: { amountReceived: true, status: true } },
            },
          });

          return this.mapInvoice(created);
        });
      } catch (err: any) {
        if (err?.code === 'P2002' && attempt < maxAttempts - 1) {
          continue;
        }
        throw err;
      }
    }
  }

  async cancel(companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.clientInvoice.findFirst({
        where: { id, companyId },
        select: { id: true, projectId: true, status: true },
      });
      if (!existing) {
        throw new NotFoundException('Client invoice not found');
      }

      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${existing.projectId} AND "companyId" = ${companyId} FOR UPDATE`;

      const activePaymentCount = await tx.clientPayment.count({
        where: {
          companyId,
          invoiceId: id,
          status: { not: 'Cancelled' },
        },
      });
      if (activePaymentCount > 0) {
        throw new BadRequestException(
          'Cannot cancel an invoice that has active payments',
        );
      }

      await tx.clientInvoice.update({
        where: { id },
        data: { status: 'Cancelled', cancelledAt: new Date() },
      });

      return { id, status: 'Cancelled' };
    });
  }
}
