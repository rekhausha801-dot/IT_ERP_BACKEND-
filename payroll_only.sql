BEGIN;
ALTER TABLE "payroll_records"
  ADD COLUMN "advanceDeduction" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "expenseNote" TEXT,
  ADD COLUMN "otherExpenses" DOUBLE PRECISION NOT NULL DEFAULT 0;
CREATE TABLE "employee_advances" (
  "id" TEXT NOT NULL,
  "advanceRequestId" TEXT,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL,
  "startDate" TIMESTAMP(3) NOT NULL,
  "monthlyDeduction" DOUBLE PRECISION NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Active',
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "employee_advances_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "advance_payments" (
  "id" TEXT NOT NULL,
  "advanceId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "payrollRecordId" TEXT,
  "month" TEXT NOT NULL,
  "amountDeducted" DOUBLE PRECISION NOT NULL,
  "balanceAfter" DOUBLE PRECISION NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "advance_payments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "employee_advances_companyId_employeeId_idx" ON "employee_advances"("companyId", "employeeId");
CREATE INDEX "advance_payments_companyId_employeeId_month_idx" ON "advance_payments"("companyId", "employeeId", "month");
CREATE UNIQUE INDEX "advance_payments_advanceId_month_key" ON "advance_payments"("advanceId", "month");
CREATE UNIQUE INDEX "employee_advances_advanceRequestId_key" ON "employee_advances"("advanceRequestId");
ALTER TABLE "advance_payments" ADD CONSTRAINT "advance_payments_advanceId_fkey"
  FOREIGN KEY ("advanceId") REFERENCES "employee_advances"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "employee_advances" ADD CONSTRAINT "employee_advances_advanceRequestId_fkey"
  FOREIGN KEY ("advanceRequestId") REFERENCES "advance_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
COMMIT;
