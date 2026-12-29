"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const fs = require("fs");
const path = require("path");
const client_1 = require("@prisma/client");
const payroll_validation_util_1 = require("../src/payroll/payroll-validation.util");
async function main() {
    const applyMode = process.argv.includes('--apply');
    const prisma = new client_1.PrismaClient();
    const secret = process.env.JWT_SECRET || 'default-erp-secret';
    try {
        const rows = await prisma.employeeBankDetails.findMany({
            include: {
                employee: { select: { employeeCode: true, firstName: true, lastName: true } },
            },
        });
        const backupDir = path.resolve(__dirname, '../backups');
        if (!fs.existsSync(backupDir)) {
            fs.mkdirSync(backupDir, { recursive: true });
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupPath = path.join(backupDir, `employee_bank_details_backup_${stamp}.json`);
        fs.writeFileSync(backupPath, JSON.stringify(rows, null, 2), 'utf8');
        console.log(`Backup written: ${backupPath} (${rows.length} rows)`);
        const unencrypted = [];
        for (const r of rows) {
            const raw = String(r.accountNumberEncrypted || '').trim();
            if (!raw)
                continue;
            const parts = raw.split(':');
            const isAesFormat = parts.length === 3 && (0, payroll_validation_util_1.decryptBankAccount)(raw, secret) !== null;
            if (!isAesFormat) {
                const empName = `${r.employee?.firstName || ''} ${r.employee?.lastName || ''}`.trim();
                unencrypted.push({
                    id: r.id,
                    employeeCode: r.employee?.employeeCode || r.employeeId,
                    name: empName,
                    masked: (0, payroll_validation_util_1.maskAccountNumber)(raw, secret) || '****',
                    validDigits: payroll_validation_util_1.ACCOUNT_NUMBER_REGEX.test(raw),
                    rawValue: raw,
                });
            }
        }
        console.log(`Mode: ${applyMode ? 'APPLY' : 'DRY-RUN'}`);
        console.log(`Total bank records: ${rows.length}`);
        console.log(`Unencrypted account numbers found: ${unencrypted.length}`);
        for (const item of unencrypted) {
            console.log(` - ${item.employeeCode} (${item.name}): ${item.masked} [validDigits=${item.validDigits}]`);
        }
        if (!applyMode) {
            console.log('Dry-run complete. No database changes were made.');
            return;
        }
        let updated = 0;
        for (const item of unencrypted) {
            if (!item.validDigits) {
                console.log(`Skipping ${item.employeeCode}: account number does not match 9-18 digits.`);
                continue;
            }
            const encrypted = (0, payroll_validation_util_1.encryptBankAccount)(item.rawValue, secret);
            await prisma.employeeBankDetails.update({
                where: { id: item.id },
                data: { accountNumberEncrypted: encrypted },
            });
            updated += 1;
        }
        console.log(`Applied encryption to ${updated} record(s).`);
    }
    finally {
        await prisma.$disconnect();
    }
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
//# sourceMappingURL=encrypt-bank-accounts.js.map