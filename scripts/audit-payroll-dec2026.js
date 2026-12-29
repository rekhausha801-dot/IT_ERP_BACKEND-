"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const client_1 = require("@prisma/client");
const payroll_validation_util_1 = require("../src/payroll/payroll-validation.util");
const payroll_service_1 = require("../src/payroll/payroll.service");
async function main() {
    const prisma = new client_1.PrismaClient();
    const secret = process.env.JWT_SECRET || 'default-erp-secret';
    try {
        const employees = await prisma.employee.findMany({
            where: { isActive: true },
            include: {
                bankDetails: true,
                department: { select: { name: true } },
                designation: { select: { name: true } },
            },
            orderBy: { employeeCode: 'asc' },
        });
        console.log(`\n=== ACTIVE EMPLOYEES AUDIT (${employees.length}) ===`);
        for (const emp of employees) {
            const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
            const missing = [];
            if (!emp.basicSalary || Number(emp.basicSalary) <= 0)
                missing.push('Basic Salary');
            if (emp.hra === null || emp.hra === undefined)
                missing.push('HRA');
            if (!emp.annualCtc || Number(emp.annualCtc) <= 0)
                missing.push('Annual CTC');
            if (!emp.bankDetails || !emp.bankDetails.bankName || !emp.bankDetails.accountNumberEncrypted || !emp.bankDetails.ifscCode) {
                missing.push('Bank Details');
            }
            const ifsc = String(emp.bankDetails?.ifscCode || '').trim().toUpperCase();
            const invalidIfsc = ifsc ? !payroll_validation_util_1.IFSC_REGEX.test(ifsc) : false;
            let bankMismatch = false;
            let bankMismatchMsg = '';
            if (emp.bankDetails?.bankName && ifsc && !invalidIfsc) {
                try {
                    (0, payroll_validation_util_1.validateBankNameMatchesIfsc)(emp.bankDetails.bankName, ifsc);
                }
                catch (e) {
                    bankMismatch = true;
                    bankMismatchMsg = e.message;
                }
            }
            const basic = Number(emp.basicSalary || 0);
            const hra = Number(emp.hra || 0);
            const annualCtc = Number(emp.annualCtc || 0);
            const fullMonthlyTotals = (0, payroll_service_1.computeTotals)({
                basicSalary: basic,
                hra,
                workingDays: 27,
                lopDays: 0,
                esiEligible: basic + hra > 0 && basic + hra <= payroll_service_1.DEFAULT_PAYROLL_SETTINGS.esiCeiling,
            }, payroll_service_1.DEFAULT_PAYROLL_SETTINGS);
            const ctcCheck = (0, payroll_validation_util_1.validateAnnualCtc)({
                basic,
                hra,
                employerPf: fullMonthlyTotals.employerPf,
                employerEsi: fullMonthlyTotals.employerEsi,
                annualCtc,
            });
            const maskedAcct = (0, payroll_validation_util_1.maskAccountNumber)(emp.bankDetails?.accountNumberEncrypted, secret) || '-';
            const decrypted = (0, payroll_validation_util_1.decryptBankAccount)(emp.bankDetails?.accountNumberEncrypted, secret);
            const isEncrypted = Boolean(emp.bankDetails?.accountNumberEncrypted?.includes(':'));
            if (missing.length > 0 || invalidIfsc || bankMismatch || ctcCheck.ctcMismatch) {
                console.log(`${emp.employeeCode} | ${name} | Acct: ${maskedAcct} (enc=${isEncrypted}, len=${decrypted?.length ?? 0}) | IFSC: ${ifsc || '-'} (invalid=${invalidIfsc}) | BankMismatch: ${bankMismatch ? bankMismatchMsg : 'No'} | CTCMismatch: ${ctcCheck.ctcMismatch ? `exp=${ctcCheck.expectedAnnualCtc}, ent=${ctcCheck.enteredAnnualCtc}, diff=${ctcCheck.difference}` : 'No'} | Missing: ${missing.join(', ') || 'None'}`);
            }
        }
        const decRecords = await prisma.payrollRecord.findMany({
            where: { month: 'December 2026' },
            orderBy: { createdAt: 'asc' },
        });
        console.log(`\n=== DECEMBER 2026 PAYROLL RECORDS (${decRecords.length}) ===`);
        for (const r of decRecords) {
            const emp = employees.find((e) => e.id === r.employeeId);
            console.log(`${emp?.employeeCode || r.employeeId} | status=${r.status} | basic=${r.basicSalary} | gross=${r.grossSalary} | ded=${r.totalDeductions} | net=${r.netPayable}`);
        }
        const decStart = new Date(Date.UTC(2026, 11, 1, 0, 0, 0, 0));
        const decEnd = new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999));
        const sampleEmp = employees.find((e) => Number(e.basicSalary || 0) > 0);
        if (sampleEmp) {
            const [atts, leaves, hols] = await Promise.all([
                prisma.attendance.findMany({
                    where: { companyId: sampleEmp.companyId, employeeId: sampleEmp.id, date: { gte: decStart, lte: decEnd } },
                    select: { date: true, status: true, overtime: true },
                }),
                prisma.leaveRequest.findMany({
                    where: { companyId: sampleEmp.companyId, employeeId: sampleEmp.id, status: 'APPROVED', startDate: { lte: decEnd }, endDate: { gte: decStart } },
                    select: { startDate: true, endDate: true, durationType: true, days: true, leaveType: true },
                }),
                prisma.companyHoliday.findMany({
                    where: { companyId: sampleEmp.companyId, status: 'PUBLISHED', date: { lte: decEnd } },
                    select: { date: true, endDate: true },
                }),
            ]);
            const holidayDates = new Set();
            for (const h of hols) {
                const s = new Date(h.date);
                const e = h.endDate ? new Date(h.endDate) : s;
                const cur = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()));
                const endMs = Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), e.getUTCDate());
                while (cur.getTime() <= endMs) {
                    holidayDates.add(`${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}-${String(cur.getUTCDate()).padStart(2, '0')}`);
                    cur.setUTCDate(cur.getUTCDate() + 1);
                }
            }
            const preview = (0, payroll_service_1.computeMonthlyPreview)({
                monthStart: decStart,
                monthEnd: decEnd,
                joiningDate: sampleEmp.joiningDate,
                masterBasic: Number(sampleEmp.basicSalary || 0),
                masterHra: Number(sampleEmp.hra || 0),
                annualCtc: Number(sampleEmp.annualCtc || 0),
                attendances: atts,
                approvedLeaves: leaves,
                holidayDates,
                settings: payroll_service_1.DEFAULT_PAYROLL_SETTINGS,
            });
            console.log(`\n=== SAMPLE CALCULATION (${sampleEmp.employeeCode} - ${sampleEmp.firstName} ${sampleEmp.lastName}) ===`);
            console.log(JSON.stringify({
                joiningDate: sampleEmp.joiningDate,
                masterBasic: Number(sampleEmp.basicSalary || 0),
                masterHra: Number(sampleEmp.hra || 0),
                annualCtc: Number(sampleEmp.annualCtc || 0),
                ...preview,
            }, null, 2));
        }
    }
    finally {
        await prisma.$disconnect();
    }
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
//# sourceMappingURL=audit-payroll-dec2026.js.map