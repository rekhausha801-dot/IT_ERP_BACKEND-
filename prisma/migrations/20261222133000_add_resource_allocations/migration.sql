CREATE TABLE "resource_allocations" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "milestoneName" TEXT,
    "assignedRole" TEXT NOT NULL,
    "allocationType" TEXT NOT NULL DEFAULT 'Full-time',
    "allocationPercentage" INTEGER NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "hoursPerDay" DOUBLE PRECISION NOT NULL DEFAULT 8,
    "hourlyCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "estimatedHours" INTEGER NOT NULL,
    "resourceCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resource_allocations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "resource_allocations_companyId_idx" ON "resource_allocations"("companyId");
CREATE INDEX "resource_allocations_employeeId_idx" ON "resource_allocations"("employeeId");
CREATE INDEX "resource_allocations_projectId_idx" ON "resource_allocations"("projectId");
CREATE INDEX "resource_allocations_status_idx" ON "resource_allocations"("status");

ALTER TABLE "resource_allocations" ADD CONSTRAINT "resource_allocations_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "resource_allocations" ADD CONSTRAINT "resource_allocations_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "resource_allocations" ADD CONSTRAINT "resource_allocations_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
