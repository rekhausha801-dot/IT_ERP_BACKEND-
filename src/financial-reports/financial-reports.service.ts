import { Injectable } from '@nestjs/common';
import { calculateAgeing } from '../accounts-receivable/accounts-receivable.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueryFinancialReportsDto } from './dto/financial-reports.dto';

function getKolkataTodayParts(): {
  year: number;
  month: number;
  day: number;
  todayStr: string;
} {
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [year, month, day] = todayStr.split('-').map(Number);
  return { year, month, day, todayStr };
}

function formatYmdUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function lastDayOfMonth(year: number, month1Based: number): string {
  const d = new Date(Date.UTC(year, month1Based, 0));
  return formatYmdUtc(d);
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, 1));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}

@Injectable()
export class FinancialReportsService {
  constructor(private readonly prisma: PrismaService) {}

  resolveDateBounds(query: QueryFinancialReportsDto): {
    startStr: string;
    endStr: string;
    todayStr: string;
  } {
    const { year, month, day, todayStr } = getKolkataTodayParts();
    const todayUtc = new Date(Date.UTC(year, month - 1, day));
    const period = query.period ?? 'fy';

    if (period === 'today') {
      return { startStr: todayStr, endStr: todayStr, todayStr };
    }
    if (period === 'week') {
      const dow = todayUtc.getUTCDay();
      const diffToMon = dow === 0 ? -6 : 1 - dow;
      const start = new Date(todayUtc.getTime() + diffToMon * 86_400_000);
      const end = new Date(start.getTime() + 6 * 86_400_000);
      return { startStr: formatYmdUtc(start), endStr: formatYmdUtc(end), todayStr };
    }
    if (period === 'month') {
      const startStr = `${year}-${String(month).padStart(2, '0')}-01`;
      return { startStr, endStr: lastDayOfMonth(year, month), todayStr };
    }
    if (period === 'last_month') {
      const prevYear = month === 1 ? year - 1 : year;
      const prevMonth = month === 1 ? 12 : month - 1;
      const startStr = `${prevYear}-${String(prevMonth).padStart(2, '0')}-01`;
      return { startStr, endStr: lastDayOfMonth(prevYear, prevMonth), todayStr };
    }
    if (period === 'quarter' || period === 'last_quarter') {
      const qIndex = Math.floor((month - 1) / 3) - (period === 'last_quarter' ? 1 : 0);
      const targetYear = qIndex < 0 ? year - 1 : year;
      const normalizedQ = (qIndex + 4) % 4;
      const qStartMonth = normalizedQ * 3 + 1;
      const qEndMonth = qStartMonth + 2;
      return {
        startStr: `${targetYear}-${String(qStartMonth).padStart(2, '0')}-01`,
        endStr: lastDayOfMonth(targetYear, qEndMonth),
        todayStr,
      };
    }
    if (period === 'prev_fy') {
      const fyYear = month >= 4 ? year - 1 : year - 2;
      return {
        startStr: `${fyYear}-04-01`,
        endStr: `${fyYear + 1}-03-31`,
        todayStr,
      };
    }
    if (period === 'custom' && query.fromDate && query.toDate) {
      return {
        startStr: query.fromDate.slice(0, 10),
        endStr: query.toDate.slice(0, 10),
        todayStr,
      };
    }

    const fyYear = month >= 4 ? year : year - 1;
    return {
      startStr: `${fyYear}-04-01`,
      endStr: `${fyYear + 1}-03-31`,
      todayStr,
    };
  }

  async getReport(companyId: string, query: QueryFinancialReportsDto) {
    const { startStr, endStr, todayStr } = this.resolveDateBounds(query);
    const startDate = new Date(`${startStr}T00:00:00.000Z`);
    const endDate = new Date(`${endStr}T23:59:59.999Z`);

    const clientFilter =
      query.clientId && query.clientId !== 'ALL'
        ? { clientId: query.clientId }
        : {};
    const projectFilter =
      query.projectId && query.projectId !== 'ALL'
        ? { projectId: query.projectId }
        : {};
    const txType = query.txType ?? 'ALL';

    const [clients, projects, allInvoices, periodPayments, periodExpenses, candidatePayslips, hardwareAssets, softwareLicenses] =
      await Promise.all([
        this.prisma.client.findMany({
          where: { companyId },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        }),
        this.prisma.project.findMany({
          where: { companyId },
          select: { id: true, code: true, name: true, clientId: true, projectType: true },
          orderBy: { name: 'asc' },
        }),
        this.prisma.clientInvoice.findMany({
          where: {
            companyId,
            status: { not: 'Cancelled' },
            ...clientFilter,
            ...projectFilter,
          },
          include: {
            client: { select: { name: true } },
            project: { select: { code: true, name: true, projectType: true } },
            payments: {
              where: { status: { not: 'Cancelled' } },
              select: { amountReceived: true, status: true },
            },
          },
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
        }),
        this.prisma.clientPayment.findMany({
          where: {
            companyId,
            status: { not: 'Cancelled' },
            ...clientFilter,
            ...projectFilter,
            paymentDate: { gte: startDate, lte: endDate },
          },
          select: {
            id: true,
            paymentCode: true,
            amountReceived: true,
            paymentDate: true,
            paymentMethod: true,
            client: { select: { name: true } },
            project: { select: { name: true } },
          },
          orderBy: { paymentDate: 'asc' },
        }),
        this.prisma.expenseClaim.findMany({
          where: {
            companyId,
            status: { in: ['APPROVED', 'REIMBURSED'] },
            expenseDate: { gte: startDate, lte: endDate },
          },
          include: {
            employee: { select: { firstName: true, lastName: true } },
          },
          orderBy: { expenseDate: 'desc' },
        }),
        this.prisma.payslip.findMany({
          where: {
            companyId,
            year: {
              gte: Number(startStr.slice(0, 4)),
              lte: Number(endStr.slice(0, 4)),
            },
          },
          include: {
            employee: { select: { firstName: true, lastName: true } },
          },
          orderBy: [{ year: 'desc' }, { month: 'desc' }, { createdAt: 'desc' }],
        }),
        this.prisma.hardwareAsset.findMany({
          where: { companyId, status: { not: 'Retired' } },
          select: {
            id: true,
            assetCode: true,
            title: true,
            assetType: true,
            purchaseDate: true,
            assetValue: true,
            status: true,
          },
          orderBy: { assetCode: 'asc' },
        }),
        this.prisma.softwareLicense.findMany({
          where: { companyId, status: { not: 'Retired' } },
          select: {
            id: true,
            licenseCode: true,
            title: true,
            licenseType: true,
            startDate: true,
            annualCost: true,
            status: true,
          },
          orderBy: { licenseCode: 'asc' },
        }),
      ]);

    const includeRevenue = txType === 'ALL' || txType === 'Revenue';
    const includeCollections = txType === 'ALL' || txType === 'Collections';
    const includeExpenses = txType === 'ALL' || txType === 'Expenses';

    const periodInvoices = allInvoices.filter((inv) => {
      const issueStr = inv.issueDate.toISOString().slice(0, 10);
      return issueStr >= startStr && issueStr <= endStr;
    });

    const totalRevenue = includeRevenue
      ? Number(
          periodInvoices
            .reduce((sum, inv) => sum + Number(inv.subtotal ?? 0), 0)
            .toFixed(2),
        )
      : 0;

    const taxableValue = Number(
      periodInvoices
        .reduce((sum, inv) => sum + Number(inv.subtotal ?? 0), 0)
        .toFixed(2),
    );
    const outputTax = Number(
      periodInvoices
        .reduce((sum, inv) => sum + Number(inv.taxAmount ?? 0), 0)
        .toFixed(2),
    );

    const amountCollected = includeCollections
      ? Number(
          periodPayments
            .reduce((sum, p) => sum + Number(p.amountReceived ?? 0), 0)
            .toFixed(2),
        )
      : 0;

    const totalExpenses = includeExpenses
      ? Number(
          periodExpenses
            .reduce((sum, e) => sum + Number(e.amount ?? 0), 0)
            .toFixed(2),
        )
      : 0;

    const cashOutflows = includeExpenses
      ? Number(
          periodExpenses
            .filter((e) => e.status === 'REIMBURSED')
            .reduce((sum, e) => sum + Number(e.amount ?? 0), 0)
            .toFixed(2),
        )
      : 0;

    const netProfit = Number((totalRevenue - totalExpenses).toFixed(2));
    const profitMargin =
      totalRevenue > 0 ? Number(((netProfit / totalRevenue) * 100).toFixed(1)) : 0;

    // Receivables: all unpaid balances as of today (client/project filtered, NOT period filtered)
    const receivablesRows = allInvoices.map((row) => {
      const invoiceAmount = Number(row.totalAmount ?? 0);
      const paidAmount = (row.payments ?? []).reduce(
        (sum, p) => sum + Number(p.amountReceived ?? 0),
        0,
      );
      const receivableAmount = Math.max(
        0,
        Number((invoiceAmount - paidAmount).toFixed(2)),
      );
      const { daysOverdue, ageingBucket } = calculateAgeing(
        row.dueDate,
        receivableAmount,
        todayStr,
      );

      let paymentStatus = 'Unpaid';
      if (receivableAmount <= 0) paymentStatus = 'Paid';
      else if (typeof daysOverdue === 'number' && daysOverdue > 0) {
        paymentStatus = 'Overdue';
      } else if (paidAmount > 0) {
        paymentStatus = 'Partially Paid';
      }

      return {
        id: row.id,
        invoiceNumber: row.invoiceNumber,
        clientName: row.client?.name ?? '—',
        projectName: row.project?.name ?? '—',
        dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : '',
        invoiceAmount,
        paidAmount: Number(paidAmount.toFixed(2)),
        outstandingBalance: receivableAmount,
        daysOverdue,
        ageingBucket,
        paymentStatus,
      };
    });

    const accountsReceivable = Number(
      receivablesRows
        .reduce((sum, r) => sum + r.outstandingBalance, 0)
        .toFixed(2),
    );

    const agingSummary = receivablesRows.reduce(
      (acc, r) => {
        if (r.outstandingBalance <= 0) return acc;
        if (r.ageingBucket === 'Not due') acc.current += r.outstandingBalance;
        else if (r.ageingBucket === '0-30') acc.d30 += r.outstandingBalance;
        else if (r.ageingBucket === '31-60') acc.d60 += r.outstandingBalance;
        else if (r.ageingBucket === '61-90') acc.d90 += r.outstandingBalance;
        else if (r.ageingBucket === 'Above 90 Days') {
          acc.d90plus += r.outstandingBalance;
        } else if (r.ageingBucket === 'No due date') {
          acc.noDueDate += r.outstandingBalance;
        }
        return acc;
      },
      { current: 0, d30: 0, d60: 0, d90: 0, d90plus: 0, noDueDate: 0 },
    );

    // Monthly trend (oldest -> newest by YYYY-MM)
    const monthMap = new Map<
      string,
      {
        monthKey: string;
        month: string;
        revenue: number;
        collected: number;
        expenses: number;
      }
    >();
    const ensureMonth = (monthKey: string) => {
      let entry = monthMap.get(monthKey);
      if (!entry) {
        entry = {
          monthKey,
          month: formatMonthLabel(monthKey),
          revenue: 0,
          collected: 0,
          expenses: 0,
        };
        monthMap.set(monthKey, entry);
      }
      return entry;
    };

    if (includeRevenue) {
      for (const inv of periodInvoices) {
        const key = inv.issueDate.toISOString().slice(0, 7);
        ensureMonth(key).revenue += Number(inv.subtotal ?? 0);
      }
    }
    if (includeCollections) {
      for (const pay of periodPayments) {
        const key = pay.paymentDate.toISOString().slice(0, 7);
        ensureMonth(key).collected += Number(pay.amountReceived ?? 0);
      }
    }
    if (includeExpenses) {
      for (const exp of periodExpenses) {
        const key = exp.expenseDate.toISOString().slice(0, 7);
        if (exp.status === 'REIMBURSED') {
          ensureMonth(key).expenses += Number(exp.amount ?? 0);
        }
      }
    }

    const monthlyTrend = Array.from(monthMap.values())
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .map((m) => ({
        ...m,
        revenue: Number(m.revenue.toFixed(2)),
        collected: Number(m.collected.toFixed(2)),
        expenses: Number(m.expenses.toFixed(2)),
      }));

    // Client-wise, Project-wise, Billing-type breakdowns (from periodInvoices)
    const clientRevMap = new Map<string, number>();
    const projectRevMap = new Map<string, number>();
    const billingTypeMap = new Map<string, number>();

    if (includeRevenue) {
      for (const inv of periodInvoices) {
        const amt = Number(inv.subtotal ?? 0);
        const cName = inv.client?.name ?? '—';
        const pName = inv.project?.name ?? '—';
        const bType = inv.project?.projectType?.trim() || 'Unspecified';
        clientRevMap.set(cName, (clientRevMap.get(cName) ?? 0) + amt);
        projectRevMap.set(pName, (projectRevMap.get(pName) ?? 0) + amt);
        billingTypeMap.set(bType, (billingTypeMap.get(bType) ?? 0) + amt);
      }
    }

    const revenueRows = includeRevenue
      ? periodInvoices.map((inv) => ({
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          clientName: inv.client?.name ?? '—',
          projectName: inv.project?.name ?? '—',
          issueDate: inv.issueDate.toISOString().slice(0, 10),
          subtotal: Number(inv.subtotal ?? 0),
          taxAmount: Number(inv.taxAmount ?? 0),
          totalAmount: Number(inv.totalAmount ?? 0),
        }))
      : [];

    const paymentRows = includeCollections
      ? periodPayments.map((p) => ({
          id: p.id,
          paymentCode: p.paymentCode,
          clientName: p.client?.name ?? '—',
          projectName: p.project?.name ?? '—',
          date: p.paymentDate.toISOString().slice(0, 10),
          paymentMethod: p.paymentMethod,
          amount: Number(p.amountReceived ?? 0),
        }))
      : [];

    const startYm = startStr.slice(0, 7);
    const endYm = endStr.slice(0, 7);
    const payrollRows = includeExpenses
      ? candidatePayslips
          .filter((p) => {
            const ym = `${p.year}-${String(p.month).padStart(2, '0')}`;
            return ym >= startYm && ym <= endYm;
          })
          .map((p) => {
            const ym = `${p.year}-${String(p.month).padStart(2, '0')}`;
            return {
              id: p.id,
              empName: p.employee
                ? `${p.employee.firstName} ${p.employee.lastName}`.trim()
                : '—',
              month: formatMonthLabel(ym),
              basicSalary: Number(p.basicSalary ?? 0),
              allowances: Number(p.allowances ?? 0),
              deductions: Number(p.deductions ?? 0),
              netSalary: Number(p.netSalary ?? 0),
              status: p.status,
            };
          })
      : [];

    const assetRows = [
      ...hardwareAssets.map((h) => ({
        id: h.id,
        code: h.assetCode,
        title: h.title,
        assetClass: 'Hardware',
        category: h.assetType,
        date: h.purchaseDate.toISOString().slice(0, 10),
        value: Number(h.assetValue ?? 0),
        status: h.status,
      })),
      ...softwareLicenses.map((s) => ({
        id: s.id,
        code: s.licenseCode,
        title: s.title,
        assetClass: 'Software',
        category: s.licenseType,
        date: s.startDate.toISOString().slice(0, 10),
        value: Number(s.annualCost ?? 0),
        status: s.status,
      })),
    ];

    const expenseRows = includeExpenses
      ? periodExpenses.map((e) => ({
          id: e.id,
          claimId: e.claimCode,
          empName: e.employee
            ? `${e.employee.firstName} ${e.employee.lastName}`.trim()
            : '—',
          category: e.category,
          amount: Number(e.amount),
          date: e.expenseDate.toISOString().slice(0, 10),
          status: e.status === 'REIMBURSED' ? 'Reimbursed' : 'Approved',
        }))
      : [];

    return {
      periodBounds: { start: startStr, end: endStr, today: todayStr },
      metrics: {
        recognizedRevenue: totalRevenue,
        amountCollected,
        accountsReceivable,
        totalExpenses,
        cashOutflows,
        netCashFlow: Number((amountCollected - cashOutflows).toFixed(2)),
        netProfit,
        profitMargin,
        paymentsCount: includeCollections ? periodPayments.length : 0,
        invoicesCount: includeRevenue ? periodInvoices.length : 0,
      },
      gstSummary: {
        taxableValue,
        outputTax,
      },
      monthlyTrend,
      clientRevenue: Array.from(clientRevMap.entries()).map(([name, value]) => ({
        name,
        value: Number(value.toFixed(2)),
      })),
      projectRevenue: Array.from(projectRevMap.entries()).map(([name, value]) => ({
        name,
        value: Number(value.toFixed(2)),
      })),
      billingTypeData: Array.from(billingTypeMap.entries()).map(([name, value]) => ({
        name,
        value: Number(value.toFixed(2)),
      })),
      receivablesRows,
      agingSummary,
      revenueRows,
      paymentRows,
      expenseRows,
      payrollRows,
      assetRows,
      filters: {
        clients: clients.map((c) => ({ id: c.id, name: c.name })),
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          clientId: p.clientId,
        })),
      },
    };
  }

  async exportCsv(companyId: string, query: QueryFinancialReportsDto): Promise<string> {
    const report = await this.getReport(companyId, query);
    const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = [
      'Invoice Number',
      'Client',
      'Project',
      'Due Date',
      'Invoice Amount (INR)',
      'Paid Amount (INR)',
      'Outstanding (INR)',
      'Days Overdue',
      'Ageing Bucket',
      'Status',
    ];
    const rows = report.receivablesRows.map((r) =>
      [
        r.invoiceNumber,
        r.clientName,
        r.projectName,
        r.dueDate,
        r.invoiceAmount.toFixed(2),
        r.paidAmount.toFixed(2),
        r.outstandingBalance.toFixed(2),
        r.daysOverdue,
        r.ageingBucket,
        r.paymentStatus,
      ]
        .map(escape)
        .join(','),
    );
    return '\uFEFF' + [headers.map(escape).join(','), ...rows].join('\n');
  }
}
