import { Prisma } from '@prisma/client';

export function getFinancialYearCode(date: Date): string {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth(); // 0 = Jan, 3 = Apr
  const fyStart = month >= 3 ? year : year - 1;
  const fyEnd = fyStart + 1;
  return `${String(fyStart).slice(-2)}${String(fyEnd).slice(-2)}`;
}

export async function getNextFinancialYearInvoiceNumber(
  tx: Prisma.TransactionClient,
  companyId: string,
  date: Date,
): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${companyId}))`;
  const fy = getFinancialYearCode(date);
  const prefix = `INV-${fy}-`;
  const last = await tx.clientInvoice.findFirst({
    where: {
      companyId,
      invoiceNumber: { startsWith: prefix },
    },
    orderBy: { invoiceNumber: 'desc' },
    select: { invoiceNumber: true },
  });
  const lastSeq = last?.invoiceNumber
    ? parseInt(last.invoiceNumber.replace(prefix, ''), 10) || 0
    : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
}
