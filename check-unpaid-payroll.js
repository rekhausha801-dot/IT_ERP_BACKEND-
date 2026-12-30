const { PrismaClient } = require('@prisma/client');
const { PayrollService } = require('./dist/payroll/payroll.service');

(async () => {
  const raw = new PrismaClient();
  const reads = ['findMany', 'findFirst', 'findUnique', 'findFirstOrThrow',
    'findUniqueOrThrow', 'count', 'aggregate', 'groupBy'];
  const prisma = raw.$extends({
    query: {
      async $allOperations({ model, operation, args, query }) {
        if (!reads.includes(operation)) {
          throw new Error(`Blocked write: ${model}.${operation}`);
        }
        const result = await query(args);
        if (model === 'PayrollRecord' && operation === 'findMany') {
          // memory-la mattum Draft; database maaraadhu
          return result.map((r) =>
            ['Paid', 'Disbursed'].includes(r.status) ? r : { ...r, status: 'Draft' });
        }
        return result;
      },
    },
  });
  const payrollService = new PayrollService(prisma);

  try {
    const unpaid = await raw.payrollRecord.findMany({
      where: { status: { notIn: ['Paid', 'Disbursed'] } },
      orderBy: [{ month: 'desc' }, { employeeId: 'asc' }],
    });
    const groups = new Map();
    for (const r of unpaid) {
      const key = `${r.companyId}::${r.month}`;
      if (!groups.has(key)) groups.set(key, { companyId: r.companyId, month: r.month, rows: [] });
      groups.get(key).rows.push(r);
    }

    const fields = ['paidDays', 'grossSalary', 'lopDeduction', 'pfDeduction',
      'esiDeduction', 'advanceDeduction', 'netPayable'];
    const diffs = [];
    for (const { companyId, month, rows } of groups.values()) {
      const computed = await payrollService.listByMonth(companyId, month);
      const byEmp = new Map(computed.map((c) => [c.employeeId, c]));
      for (const r of rows) {
        const c = byEmp.get(r.employeeId);
        if (!c) continue;
        const changed = fields.some((f) =>
          Math.round(Number(r[f])) !== Math.round(Number(c[f])));
        if (!changed) continue;
        const row = {
          empCode: c.empId,
          month: r.month,
          status: r.status,
          manual: Boolean(c.isManuallyEdited),
        };
        for (const f of fields) row[f] = `${r[f]} -> ${c[f]}`;
        diffs.push(row);
      }
    }
    console.log(`Checked: ${unpaid.length}, Different: ${diffs.length}`);
    console.table(diffs);
  } finally {
    await raw.$disconnect();
  }
})();