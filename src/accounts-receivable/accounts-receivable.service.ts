import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  QueryAccountsReceivableDto,
  UpdateReceivableDto,
} from './dto/accounts-receivable.dto';

export type ReceivableStatus =
  | 'Paid'
  | 'Overdue'
  | 'Partially Paid'
  | 'Unpaid';
export type AgeingBucket =
  | 'Paid'
  | 'No due date'
  | 'Not due'
  | '0-30'
  | '31-60'
  | '61-90'
  | 'Above 90 Days';

export interface ReceivableItem {
  id: string;
  invoiceNumber: string;
  clientId: string;
  clientName: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  issueDate: string;
  dueDate: string;
  invoiceAmount: number;
  paidAmount: number;
  receivableAmount: number;
  daysOverdue: number | '-';
  ageingBucket: AgeingBucket;
  status: ReceivableStatus;
  collectionOwner: string;
  followUpNotes: string;
  notes: string;
}

function getTodayDateString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function toUtcMidnightMs(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

function parseDateOnly(
  input: Date | string | null | undefined,
): string | null {
  if (!input) return null;

  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return input.toISOString().slice(0, 10);
  }

  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  let ymd: string | null = null;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    ymd = trimmed.slice(0, 10);
  } else if (/^\d{2}-\d{2}-\d{4}$/.test(trimmed)) {
    const [dd, mm, yyyy] = trimmed.split('-');
    ymd = `${yyyy}-${mm}-${dd}`;
  }

  if (ymd) {
    const parsed = new Date(`${ymd}T00:00:00.000Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== ymd
    ) {
      return null;
    }
    return ymd;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

export function calculateAgeing(
  dueDateInput: Date | string | null | undefined,
  receivableAmount: number,
  todayStr: string = getTodayDateString(),
): { daysOverdue: number | '-'; ageingBucket: AgeingBucket } {
  if (receivableAmount <= 0) {
    return { daysOverdue: 0, ageingBucket: 'Paid' };
  }

  const dueDateStr = parseDateOnly(dueDateInput);
  if (!dueDateStr) {
    return { daysOverdue: '-', ageingBucket: 'No due date' };
  }

  const todayMs = toUtcMidnightMs(todayStr);
  const dueMs = toUtcMidnightMs(dueDateStr);
  const rawDiffDays = Math.floor((todayMs - dueMs) / 86_400_000);
  const daysOverdue = rawDiffDays > 0 ? rawDiffDays : 0;

  let ageingBucket: AgeingBucket = 'Not due';
  if (daysOverdue > 90) {
    ageingBucket = 'Above 90 Days';
  } else if (daysOverdue >= 61) {
    ageingBucket = '61-90';
  } else if (daysOverdue >= 31) {
    ageingBucket = '31-60';
  } else if (daysOverdue >= 1) {
    ageingBucket = '0-30';
  }

  return { daysOverdue, ageingBucket };
}

@Injectable()
export class AccountsReceivableService {
  constructor(private readonly prisma: PrismaService) {}

  private computeReceivable(row: any, todayStr: string): ReceivableItem {
    const invoiceAmount = Number(row.totalAmount ?? 0);
    const paidAmount = (row.payments ?? [])
      .filter((p: any) => p.status !== 'Cancelled')
      .reduce((sum: number, p: any) => sum + Number(p.amountReceived ?? 0), 0);
    const receivableAmount = Math.max(
      0,
      Number((invoiceAmount - paidAmount).toFixed(2)),
    );

    const issueDate = parseDateOnly(row.issueDate) ?? '';
    const dueDate = parseDateOnly(row.dueDate) ?? '';

    const { daysOverdue, ageingBucket } = calculateAgeing(
      row.dueDate,
      receivableAmount,
      todayStr,
    );

    let status: ReceivableStatus = 'Unpaid';
    if (receivableAmount <= 0) {
      status = 'Paid';
    } else if (typeof daysOverdue === 'number' && daysOverdue > 0) {
      status = 'Overdue';
    } else if (paidAmount > 0) {
      status = 'Partially Paid';
    }

    return {
      id: row.id,
      invoiceNumber: row.invoiceNumber,
      clientId: row.clientId,
      clientName: row.client?.name ?? '—',
      projectId: row.projectId,
      projectCode: row.project?.code ?? '—',
      projectName: row.project?.name ?? '—',
      issueDate,
      dueDate,
      invoiceAmount,
      paidAmount: Number(paidAmount.toFixed(2)),
      receivableAmount,
      daysOverdue,
      ageingBucket,
      status,
      collectionOwner: row.collectionOwner ?? '',
      followUpNotes: row.followUpNotes ?? '',
      notes: row.notes ?? '',
    };
  }

  private async getFilteredItems(
    companyId: string,
    query: QueryAccountsReceivableDto,
  ): Promise<ReceivableItem[]> {
    const rows = await this.prisma.clientInvoice.findMany({
      where: {
        companyId,
        status: { not: 'Cancelled' },
      },
      include: {
        client: { select: { name: true } },
        project: { select: { code: true, name: true } },
        payments: {
          where: { status: { not: 'Cancelled' } },
          select: { amountReceived: true, status: true },
        },
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
    });

    const todayStr = getTodayDateString();
    const mapped = rows.map((r) => this.computeReceivable(r, todayStr));

    const search = query.search?.trim().toLowerCase() ?? '';
    const statusFilter = query.status?.trim() ?? '';
    const fromDate = query.fromDate?.slice(0, 10) ?? '';
    const toDate = query.toDate?.slice(0, 10) ?? '';

    return mapped.filter((item) => {
      if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) {
        return false;
      }
      if ((fromDate || toDate) && !item.dueDate) {
        return false;
      }
      if (fromDate && item.dueDate < fromDate) {
        return false;
      }
      if (toDate && item.dueDate > toDate) {
        return false;
      }
      if (search) {
        const hay = [
          item.invoiceNumber,
          item.clientName,
          item.projectCode,
          item.projectName,
          item.collectionOwner,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) {
          return false;
        }
      }
      return true;
    });
  }

  async findAll(companyId: string, query: QueryAccountsReceivableDto) {
    const filtered = await this.getFilteredItems(companyId, query);
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const start = (page - 1) * limit;
    const items = filtered.slice(start, start + limit);

    const summary = filtered.reduce(
      (acc, item) => {
        acc.totalRecords += 1;
        if (item.status === 'Paid') acc.paidCount += 1;
        else if (item.status === 'Overdue') acc.overdueCount += 1;
        else if (item.status === 'Partially Paid') acc.partiallyPaidCount += 1;
        else if (item.status === 'Unpaid') acc.unpaidCount += 1;
        acc.totalReceivable += item.receivableAmount;
        acc.totalInvoiced += item.invoiceAmount;
        acc.totalPaid += item.paidAmount;
        return acc;
      },
      {
        totalRecords: 0,
        paidCount: 0,
        overdueCount: 0,
        partiallyPaidCount: 0,
        unpaidCount: 0,
        totalReceivable: 0,
        totalInvoiced: 0,
        totalPaid: 0,
      },
    );

    return {
      items,
      total: filtered.length,
      page,
      limit,
      summary: {
        ...summary,
        totalReceivable: Number(summary.totalReceivable.toFixed(2)),
        totalInvoiced: Number(summary.totalInvoiced.toFixed(2)),
        totalPaid: Number(summary.totalPaid.toFixed(2)),
      },
    };
  }

  async exportCsv(companyId: string, query: QueryAccountsReceivableDto): Promise<string> {
    const filtered = await this.getFilteredItems(companyId, query);
    const headers = [
      'Invoice Number',
      'Client',
      'Project',
      'Issue Date',
      'Due Date',
      'Invoice Amount (INR)',
      'Paid Amount (INR)',
      'Receivable (INR)',
      'Days Overdue',
      'Ageing Bucket',
      'Status',
      'Owner',
      'Follow-up Notes',
    ];

    const escapeCell = (val: unknown) =>
      `"${String(val ?? '').replace(/"/g, '""')}"`;

    const lines = filtered.map((item) =>
      [
        item.invoiceNumber,
        item.clientName,
        `${item.projectCode} - ${item.projectName}`,
        item.issueDate,
        item.dueDate,
        item.invoiceAmount.toFixed(2),
        item.paidAmount.toFixed(2),
        item.receivableAmount.toFixed(2),
        item.daysOverdue,
        item.ageingBucket,
        item.status,
        item.collectionOwner,
        item.followUpNotes,
      ]
        .map(escapeCell)
        .join(','),
    );

    return [headers.map(escapeCell).join(','), ...lines].join('\n');
  }

  async update(companyId: string, id: string, dto: UpdateReceivableDto) {
    const existing = await this.prisma.clientInvoice.findFirst({
      where: {
        id,
        companyId,
        status: { not: 'Cancelled' },
      },
    });
    if (!existing) {
      throw new NotFoundException('Receivable invoice not found');
    }

    const data: Record<string, any> = {};
    if (dto.dueDate !== undefined) {
      const nextDueDate = new Date(dto.dueDate);
      const issueStr = existing.issueDate.toISOString().slice(0, 10);
      const nextDueStr = nextDueDate.toISOString().slice(0, 10);
      if (nextDueStr < issueStr) {
        throw new BadRequestException(
          'Due date must be on or after the invoice issue date',
        );
      }
      data.dueDate = nextDueDate;
    }
    if (dto.collectionOwner !== undefined) {
      data.collectionOwner = dto.collectionOwner.trim() || null;
    }
    if (dto.followUpNotes !== undefined) {
      data.followUpNotes = dto.followUpNotes.trim() || null;
    }
    if (dto.notes !== undefined) {
      data.notes = dto.notes.trim() || null;
    }

    const updated = await this.prisma.clientInvoice.update({
      where: { id },
      data,
      include: {
        client: { select: { name: true } },
        project: { select: { code: true, name: true } },
        payments: {
          where: { status: { not: 'Cancelled' } },
          select: { amountReceived: true, status: true },
        },
      },
    });

    return this.computeReceivable(updated, getTodayDateString());
  }
}
