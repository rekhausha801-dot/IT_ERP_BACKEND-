CREATE TABLE IF NOT EXISTS "leave_quotas" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "leaveType" TEXT NOT NULL,
  "assignedDays" DOUBLE PRECISION NOT NULL,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "leave_quotas_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "leave_quotas_employeeId_year_leaveType_key" ON "leave_quotas"("employeeId", "year", "leaveType");
CREATE INDEX IF NOT EXISTS "leave_quotas_companyId_year_idx" ON "leave_quotas"("companyId", "year");
