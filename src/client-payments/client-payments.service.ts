import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateClientPaymentDto } from './dto/client-payment.dto';

@Injectable()
export class ClientPaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  private mapPayment(row: any) {
    return {
      id: row.id,
      paymentId: row.paymentCode,
      clientId: row.clientId,
      clientName: row.client?.name ?? '—',
      projectId: row.projectId,
      projectCode: row.project?.projectCode ?? '',
      projectName: row.project?.name ?? '—',
      projectValue: Number(row.project?.projectValue ?? 0),
      invoiceId: row.invoiceId ?? null,
      invoiceNumber: row.invoice?.invoiceNumber ?? row.invoiceNumber ?? '',
      amountReceived: Number(row.amountReceived),
      advanceAmount: Number(row.advanceAmount ?? 0),
      paymentDate: row.paymentDate.toISOString().slice(0, 10),
      paymentMethod: row.paymentMethod,
      referenceNumber: row.referenceNumber ?? '',
      status: row.status,
      remarks: row.remarks ?? '',
    };
  }

  async findAll(companyId: string) {
    const rows = await this.prisma.clientPayment.findMany({
      where: { companyId },
      include: {
        client: { select: { name: true } },
        project: { select: { name: true, projectValue: true } },
        invoice: { select: { invoiceNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapPayment(r));
  }

  async create(companyId: string, dto: CreateClientPaymentDto) {
    const totalPaymentNow =
      Number(dto.amountReceived || 0) + Number(dto.advanceAmount || 0);
    if (totalPaymentNow <= 0) {
      throw new BadRequestException('Payment amount must be greater than zero');
    }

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
              'Project budget/value is not set or is 0',
            );
          }

          const agg = await tx.clientPayment.aggregate({
            where: {
              companyId,
              projectId: dto.projectId,
              status: { not: 'Cancelled' },
            },
            _sum: { amountReceived: true },
          });

          const previouslyPaid = Number(agg._sum.amountReceived ?? 0);
          const outstandingBalance = Math.max(0, projectValue - previouslyPaid);

          if (totalPaymentNow > outstandingBalance) {
            throw new BadRequestException(
              `Payment exceeds outstanding balance (₹${outstandingBalance.toLocaleString('en-IN')})`,
            );
          }

          let resolvedInvoiceNumber = dto.invoiceNumber ?? null;
          if (dto.invoiceId) {
            const invoice = await tx.clientInvoice.findFirst({
              where: {
                id: dto.invoiceId,
                companyId,
                clientId: dto.clientId,
                projectId: dto.projectId,
              },
              include: {
                payments: {
                  where: { status: { not: 'Cancelled' } },
                  select: { amountReceived: true },
                },
              },
            });
            if (!invoice) {
              throw new NotFoundException(
                'Invoice not found for this company, client, and project',
              );
            }
            if (invoice.status === 'Cancelled') {
              throw new BadRequestException(
                'Cannot record payment against a cancelled invoice',
              );
            }
            const invPaid = invoice.payments.reduce(
              (s, p) => s + Number(p.amountReceived ?? 0),
              0,
            );
            const invPending = Math.max(
              0,
              Number(invoice.totalAmount) - invPaid,
            );
            if (totalPaymentNow > invPending) {
              throw new BadRequestException(
                `Payment exceeds invoice pending balance (₹${invPending.toLocaleString('en-IN')})`,
              );
            }
            resolvedInvoiceNumber = invoice.invoiceNumber;
          }

          const newPaid = previouslyPaid + totalPaymentNow;
          const nextStatus =
            newPaid >= projectValue ? 'Paid' : 'Partially Paid';

          const count = await tx.clientPayment.count({
            where: { companyId },
          });
          const paymentCode = `PAY-${String(count + 1 + attempt).padStart(4, '0')}`;

          const created = await tx.clientPayment.create({
            data: {
              paymentCode,
              companyId,
              clientId: dto.clientId,
              projectId: dto.projectId,
              invoiceId: dto.invoiceId ?? null,
              invoiceNumber: resolvedInvoiceNumber,
              amountReceived: totalPaymentNow,
              advanceAmount: Number(dto.advanceAmount ?? 0),
              paymentDate: new Date(dto.paymentDate),
              paymentMethod: dto.paymentMethod,
              referenceNumber: dto.referenceNumber ?? null,
              status: nextStatus,
              remarks: dto.remarks ?? null,
            },
            include: {
              client: { select: { name: true } },
              project: {
                select: { name: true, projectValue: true },
              },
            },
          });

          return this.mapPayment(created);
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
    const existing = await this.prisma.clientPayment.findFirst({
      where: { id, companyId },
    });
    if (!existing) {
      throw new NotFoundException('Client payment not found');
    }

    await this.prisma.clientPayment.update({
      where: { id },
      data: { status: 'Cancelled' },
    });

    return { id, status: 'Cancelled' };
  }
}
