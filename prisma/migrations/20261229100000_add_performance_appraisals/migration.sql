-- CreateTable
CREATE TABLE "performance_appraisals" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "reviewCycle" TEXT NOT NULL,
    "rating" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "kpiSummary" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "performance_appraisals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "performance_appraisals_companyId_idx" ON "performance_appraisals"("companyId");

-- CreateIndex
CREATE INDEX "performance_appraisals_employeeId_idx" ON "performance_appraisals"("employeeId");

-- CreateIndex
CREATE INDEX "performance_appraisals_reviewedById_idx" ON "performance_appraisals"("reviewedById");

-- CreateIndex
CREATE UNIQUE INDEX "performance_appraisals_companyId_employeeId_reviewCycle_key" ON "performance_appraisals"("companyId", "employeeId", "reviewCycle");

-- AddForeignKey
ALTER TABLE "performance_appraisals" ADD CONSTRAINT "performance_appraisals_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_appraisals" ADD CONSTRAINT "performance_appraisals_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_appraisals" ADD CONSTRAINT "performance_appraisals_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Grant Performance & KPI view/create/edit permissions to HR, Admin, and Project Manager roles
INSERT INTO "role_permissions" ("id", "roleId", "permissionId", "createdAt")
SELECT
    md5(r."id" || ':' || p."id"),
    r."id",
    p."id",
    CURRENT_TIMESTAMP
FROM "roles" r
CROSS JOIN "permissions" p
WHERE UPPER(REPLACE(TRIM(r."name"), ' ', '_')) IN ('PROJECT_MANAGER', 'HR_MANAGER', 'HR', 'ADMIN')
  AND p."module" = 'performance'
  AND p."action" IN ('view', 'create', 'edit')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
