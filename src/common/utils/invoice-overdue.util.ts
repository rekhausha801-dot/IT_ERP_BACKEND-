export type InvoiceReceivableStatus =
  | 'Paid'
  | 'Overdue'
  | 'Partially Paid'
  | 'Unpaid';

export type InvoiceAgeingBucket =
  | 'Paid'
  | 'No due date'
  | 'Not due'
  | '0-30'
  | '31-60'
  | '61-90'
  | 'Above 90 Days';

export function getKolkataTodayDateString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function parseInvoiceDateOnly(
  input?: Date | string | null,
): string | null {
  if (!input) return null;
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return input.toISOString().slice(0, 10);
  }
  const s = String(input).trim();
  if (!s) return null;
  const iso = s.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

function toUtcMidnightMs(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

export function getEffectiveInvoiceDueDate(
  dueDateInput?: Date | string | null,
  nextPaymentDateInput?: Date | string | null,
  balance?: number,
): string | null {
  const nextStr = parseInvoiceDateOnly(nextPaymentDateInput);
  if (nextStr && Number(balance ?? 0) > 0) {
    return nextStr;
  }
  return parseInvoiceDateOnly(dueDateInput);
}

export function calculateInvoiceAgeingAndStatus(params: {
  dueDate?: Date | string | null;
  nextPaymentDate?: Date | string | null;
  totalAmount: number;
  paidAmount: number;
  recordStatus?: string | null;
  todayStr?: string;
}): {
  receivableAmount: number;
  dueDate: string;
  nextPaymentDate: string;
  effectiveDueDate: string;
  daysOverdue: number | '-';
  ageingBucket: InvoiceAgeingBucket;
  status: InvoiceReceivableStatus | 'Cancelled';
} {
  const todayStr = params.todayStr ?? getKolkataTodayDateString();
  const totalAmount = Number(params.totalAmount ?? 0);
  const paidAmount = Number(params.paidAmount ?? 0);
  const receivableAmount = Math.max(
    0,
    Number((totalAmount - paidAmount).toFixed(2)),
  );
  const dueDate = parseInvoiceDateOnly(params.dueDate) ?? '';
  const nextPaymentDate = parseInvoiceDateOnly(params.nextPaymentDate) ?? '';
  const effectiveDueDate =
    getEffectiveInvoiceDueDate(
      params.dueDate,
      params.nextPaymentDate,
      receivableAmount,
    ) ?? '';

  let daysOverdue: number | '-' = '-';
  let ageingBucket: InvoiceAgeingBucket = 'No due date';

  if (receivableAmount <= 0) {
    daysOverdue = '-';
    ageingBucket = 'Paid';
  } else if (!effectiveDueDate) {
    daysOverdue = '-';
    ageingBucket = 'No due date';
  } else {
    const todayMs = toUtcMidnightMs(todayStr);
    const dueMs = toUtcMidnightMs(effectiveDueDate);
    const diffDays = Math.floor((todayMs - dueMs) / 86_400_000);
    if (diffDays <= 0) {
      daysOverdue = 0;
      ageingBucket = 'Not due';
    } else {
      daysOverdue = diffDays;
      if (diffDays <= 30) ageingBucket = '0-30';
      else if (diffDays <= 60) ageingBucket = '31-60';
      else if (diffDays <= 90) ageingBucket = '61-90';
      else ageingBucket = 'Above 90 Days';
    }
  }

  let status: InvoiceReceivableStatus | 'Cancelled' = 'Unpaid';
  if (params.recordStatus === 'Cancelled') {
    status = 'Cancelled';
  } else if (receivableAmount <= 0) {
    status = 'Paid';
  } else if (typeof daysOverdue === 'number' && daysOverdue > 0) {
    status = 'Overdue';
  } else if (paidAmount > 0) {
    status = 'Partially Paid';
  }

  return {
    receivableAmount,
    dueDate,
    nextPaymentDate,
    effectiveDueDate,
    daysOverdue,
    ageingBucket,
    status,
  };
}
