CREATE TABLE IF NOT EXISTS "payroll_records" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "basicSalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "hra" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "allowances" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "overtimePay" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "bonus" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "grossSalary" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "pfDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "esiDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "tdsDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "lopDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "otherDeductions" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "totalDeductions" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "netPayable" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "workingDays" DOUBLE PRECISION NOT NULL DEFAULT 26,
  "paidDays" DOUBLE PRECISION NOT NULL DEFAULT 26,
  "lopDays" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "reason" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Pending Approval',
  "approvedBy" TEXT,
  "approvedAt" TIMESTAMP(3),
  "disbursedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payroll_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "payroll_records_companyId_employeeId_month_key" ON "payroll_records"("companyId", "employeeId", "month");
CREATE INDEX IF NOT EXISTS "payroll_records_companyId_month_idx" ON "payroll_records"("companyId", "month");
