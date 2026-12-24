-- CreateTable: hardware_assets
CREATE TABLE "hardware_assets" (
  "id" TEXT NOT NULL,
  "assetCode" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "serialNumber" TEXT,
  "location" TEXT NOT NULL,
  "assetType" TEXT NOT NULL,
  "purchaseDate" DATE NOT NULL,
  "warrantyEndDate" DATE,
  "assetValue" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'In Stock',
  "retiredAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "hardware_assets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "hardware_assets_companyId_assetCode_key" ON "hardware_assets"("companyId", "assetCode");
CREATE UNIQUE INDEX "hardware_assets_companyId_serialNumber_key" ON "hardware_assets"("companyId", "serialNumber");
CREATE INDEX "hardware_assets_companyId_idx" ON "hardware_assets"("companyId");
ALTER TABLE "hardware_assets" ADD CONSTRAINT "hardware_assets_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: software_licenses
CREATE TABLE "software_licenses" (
  "id" TEXT NOT NULL,
  "licenseCode" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "vendor" TEXT NOT NULL,
  "licenseType" TEXT NOT NULL,
  "owner" TEXT,
  "seatCount" INTEGER NOT NULL DEFAULT 1,
  "startDate" DATE NOT NULL,
  "renewalDate" DATE NOT NULL,
  "annualCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'Active',
  "retiredAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "software_licenses_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "software_licenses_companyId_licenseCode_key" ON "software_licenses"("companyId", "licenseCode");
CREATE INDEX "software_licenses_companyId_idx" ON "software_licenses"("companyId");
ALTER TABLE "software_licenses" ADD CONSTRAINT "software_licenses_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: asset_assignments
CREATE TABLE "asset_assignments" (
  "id" TEXT NOT NULL,
  "assignmentCode" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "assetId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "assignedBy" TEXT,
  "assignedDate" DATE NOT NULL,
  "expectedReturnDate" DATE,
  "returnedDate" DATE,
  "status" TEXT NOT NULL DEFAULT 'Active',
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "asset_assignments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "asset_assignments_companyId_assignmentCode_key" ON "asset_assignments"("companyId", "assignmentCode");
CREATE UNIQUE INDEX "asset_assignments_active_asset_key" ON "asset_assignments"("assetId") WHERE "returnedDate" IS NULL;
CREATE INDEX "asset_assignments_companyId_idx" ON "asset_assignments"("companyId");
CREATE INDEX "asset_assignments_assetId_idx" ON "asset_assignments"("assetId");
CREATE INDEX "asset_assignments_employeeId_idx" ON "asset_assignments"("employeeId");
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "hardware_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable: asset_maintenance
CREATE TABLE "asset_maintenance" (
  "id" TEXT NOT NULL,
  "maintenanceCode" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "assetId" TEXT NOT NULL,
  "vendor" TEXT NOT NULL,
  "serviceType" TEXT NOT NULL,
  "owner" TEXT,
  "serviceDate" DATE NOT NULL,
  "nextDueDate" DATE,
  "repairCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'Scheduled',
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "asset_maintenance_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "asset_maintenance_companyId_maintenanceCode_key" ON "asset_maintenance"("companyId", "maintenanceCode");
CREATE INDEX "asset_maintenance_companyId_idx" ON "asset_maintenance"("companyId");
CREATE INDEX "asset_maintenance_assetId_idx" ON "asset_maintenance"("assetId");
ALTER TABLE "asset_maintenance" ADD CONSTRAINT "asset_maintenance_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_maintenance" ADD CONSTRAINT "asset_maintenance_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "hardware_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
