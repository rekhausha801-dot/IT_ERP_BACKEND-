ALTER TABLE "payroll_records"
ADD COLUMN "paymentStatusChangedBy" TEXT,
ADD COLUMN "paymentStatusChangedAt" TIMESTAMP(3);
