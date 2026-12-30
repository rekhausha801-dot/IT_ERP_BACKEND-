import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateClientInvoiceDto } from './dto/client-invoice.dto';
import { getNextFinancialYearInvoiceNumber } from './invoice-number.helper';

function getKolkataTodayString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parsePaymentTermsDays(
  paymentTerms?: string | null,
  fallbackDays = 30,
): number {
  const raw = (paymentTerms ?? '').trim();
  if (raw) {
    if (/due\s*on\s*receipt|immediate/i.test(raw)) {
      return 0;
    }
    const match = raw.match(/(?:net\s*)?(\d+)\s*(?:days?)?/i);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  }
  return Number.isFinite(fallbackDays) && fallbackDays >= 0 ? fallbackDays : 30;
}

@Injectable()
export class ClientInvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  private mapInvoice(row: any) {
    const totalAmount = Number(row.totalAmount ?? 0);
    const paidAmount = (row.payments ?? [])
      .filter((p: any) => p.status !== 'Cancelled')
      .reduce((sum: number, p: any) => sum + Number(p.amountReceived ?? 0), 0);
    const pendingAmount = Math.max(0, totalAmount - paidAmount);

    const dueStr = row.dueDate.toISOString().slice(0, 10);
    const todayStr = getKolkataTodayString();

    let computedStatus = 'Unpaid';
    if (row.status === 'Cancelled') {
      computedStatus = 'Cancelled';
    } else if (paidAmount >= totalAmount && totalAmount > 0) {
      computedStatus = 'Paid';
    } else if (dueStr < todayStr) {
      computedStatus = 'Overdue';
    } else if (paidAmount > 0) {
      computedStatus = 'Partially Paid';
    }

    const subtotal = Number(row.subtotal);
    const taxAmount = Number(row.taxAmount ?? 0);
    const gstRate =
      subtotal > 0 ? Number(((taxAmount / subtotal) * 100).toFixed(2)) : 0;
    const clientAddress = [
      row.client?.address,
      row.client?.city,
      row.client?.state,
      row.client?.pincode,
    ]
      .filter(Boolean)
      .join(', ');

    return {
      id: row.id,
      invoiceNumber: row.invoiceNumber,
      clientId: row.clientId,
      clientName: row.client?.name ?? '—',
      clientAddress,
      clientGstin: row.client?.gstNumber ?? '',
      projectId: row.projectId,
      projectName: row.project?.name ?? '—',
      projectValue: Number(row.project?.projectValue ?? 0),
      issueDate: row.issueDate.toISOString().slice(0, 10),
      dueDate: row.dueDate.toISOString().slice(0, 10),
      subtotal,
      gstRate,
      taxAmount,
      totalAmount,
      paidAmount,
      pendingAmount,
      status: computedStatus,
      recordStatus: row.status,
      cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
      notes: row.notes ?? '',
    };
  }

  async getDefaults(
    companyId: string,
  ): Promise<{ paymentTermsDays: number; defaultGstRate: number }> {
    const [paymentSettings, taxSettings] = await Promise.all([
      this.prisma.paymentSettings.findUnique({
        where: { companyId },
        select: { paymentTermsDays: true },
      }),
      this.prisma.taxSettings.findUnique({
        where: { companyId },
        select: { gstRate: true },
      }),
    ]);
    return {
      paymentTermsDays: paymentSettings?.paymentTermsDays ?? 30,
      defaultGstRate: taxSettings ? Number(taxSettings.gstRate) : 18,
    };
  }

  async findAll(companyId: string) {
    const rows = await this.prisma.clientInvoice.findMany({
      where: { companyId },
      include: {
        client: {
          select: {
            name: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
            gstNumber: true,
          },
        },
        project: { select: { name: true, projectValue: true } },
        payments: { select: { amountReceived: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapInvoice(r));
  }

  async create(companyId: string, dto: CreateClientInvoiceDto) {
    const issueStr = dto.issueDate.slice(0, 10);
    const issueDate = new Date(`${issueStr}T00:00:00.000Z`);
    if (dto.dueDate) {
      const dueStr = dto.dueDate.slice(0, 10);
      if (dueStr < issueStr) {
        throw new BadRequestException('Due date must be on or after issue date');
      }
    }

    const subtotal = Number(Number(dto.subtotal).toFixed(2));
    if (subtotal <= 0) {
      throw new BadRequestException('Subtotal must be greater than zero');
    }

    if (dto.gstRate === undefined || dto.gstRate === null) {
      throw new BadRequestException('GST % is required');
    }
    const effectiveGstRate = Number(dto.gstRate);
    if (!Number.isFinite(effectiveGstRate) || effectiveGstRate < 0 || effectiveGstRate > 100) {
      throw new BadRequestException('GST % must be between 0 and 100');
    }

    const taxAmount = Number(((subtotal * effectiveGstRate) / 100).toFixed(2));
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
              paymentTerms: string | null;
            }>
          >`SELECT id, "clientId", "companyId", "projectValue", "paymentTerms" FROM projects WHERE id = ${dto.projectId} AND "companyId" = ${companyId} FOR UPDATE`;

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

          const existingActiveCount = await tx.clientInvoice.count({
            where: {
              companyId,
              projectId: dto.projectId,
              status: { not: 'Cancelled' },
            },
          });
          if (existingActiveCount > 0) {
            throw new BadRequestException(
              'Only one active invoice is allowed per project',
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

          let dueDate: Date;
          if (dto.dueDate) {
            dueDate = new Date(`${dto.dueDate.slice(0, 10)}T00:00:00.000Z`);
          } else {
            const paymentSettings = await tx.paymentSettings.findUnique({
              where: { companyId },
              select: { paymentTermsDays: true },
            });
            const termDays = parsePaymentTermsDays(
              project.paymentTerms,
              paymentSettings?.paymentTermsDays ?? 30,
            );
            dueDate = new Date(issueDate.getTime() + termDays * 86_400_000);
          }

          const invoiceNumber = await getNextFinancialYearInvoiceNumber(
            tx,
            companyId,
            issueDate,
          );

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
              collectionOwner: dto.collectionOwner?.trim() || null,
              followUpNotes: dto.followUpNotes?.trim() || null,
            },
            include: {
              client: {
          select: {
            name: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
            gstNumber: true,
          },
        },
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
