import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import * as jwt from 'jsonwebtoken';

async function main() {
  const prisma = new PrismaClient();
  try {
    const adminUser = await prisma.user.findFirst({
      where: {
        isActive: true,
        role: { name: { in: ['ADMIN', 'SUPER_ADMIN', 'COMPANY_ADMIN', 'HR_MANAGER', 'HR'] } },
      },
      include: { role: true },
    });
    if (!adminUser) {
      console.error('No active user found');
      process.exit(1);
    }
    const secret = process.env.JWT_SECRET || 'default-erp-secret';
    const token = jwt.sign(
      {
        sub: adminUser.id,
        email: adminUser.email,
        companyId: adminUser.companyId,
        roleName: adminUser.role?.name || 'ADMIN',
      },
      secret,
      { expiresIn: '5m' },
    );

    const res = await fetch('http://localhost:5000/api/v1/payroll?month=December%202026', {
      headers: { Authorization: `Bearer ${token}` },
    });
    console.log('HTTP Status:', res.status);
    const json: any = await res.json();
    if (!res.ok) {
      console.log('Error body:', json);
      return;
    }
    const rows = Array.isArray(json) ? json : json?.data || [];
    console.log('Total rows:', rows.length);

    for (const code of ['EMP-041', 'EMP-039', 'EMP-038']) {
      const r = rows.find((x: any) => x.empId === code);
      console.log(`\n--- ${code} ---`);
      console.log(
        JSON.stringify(
          r
            ? {
                empId: r.empId,
                employeeId: r.employeeId,
                name: r.name,
                status: r.status,
                isIncomplete: r.isIncomplete,
                missingFields: r.missingFields,
                maskedAccountNumber: r.maskedAccountNumber,
                paidDays: r.paidDays,
                grossSalary: r.grossSalary,
                pfDeduction: r.pfDeduction,
                esiDeduction: r.esiDeduction,
                professionalTax: r.professionalTax,
                ptConfigured: r.ptConfigured,
                tdsDeduction: r.tdsDeduction,
                tdsConfigured: r.tdsConfigured,
                otherDeductions: r.otherDeductions,
                totalDeductions: r.totalDeductions,
                netPayable: r.netPayable,
              }
            : null,
          null,
          2,
        ),
      );
    }

    // Test Edit validation on EMP-038 (invalid IFSC rejected) & EMP-041 (bank warning requires HR verification)
    const emp38 = rows.find((x: any) => x.empId === 'EMP-038');
    const emp41 = rows.find((x: any) => x.empId === 'EMP-041');
    if (emp38) {
      const r38 = await fetch(`http://localhost:5000/api/v1/payroll/row/${emp38.employeeId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: 'December 2026', ifscCode: 'HDFC1234446678', reason: 'Test validation' }),
      });
      console.log('\n--- PATCH EMP-038 (invalid IFSC) ---', r38.status, await r38.json());
    }
    if (emp41) {
      const r41 = await fetch(`http://localhost:5000/api/v1/payroll/row/${emp41.employeeId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: 'December 2026', bonus: 100, reason: 'Test without HR verify' }),
      });
      console.log('\n--- PATCH EMP-041 (bank mismatch/dup without hrVerified) ---', r41.status, await r41.json());
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
