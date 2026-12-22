CREATE TABLE "client_requirements" (
    "id" TEXT NOT NULL,
    "requirementCode" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "enquiryId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'Medium',
    "status" TEXT NOT NULL DEFAULT 'Open',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_requirements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "client_requirements_companyId_requirementCode_key" ON "client_requirements"("companyId", "requirementCode");
CREATE INDEX "client_requirements_companyId_idx" ON "client_requirements"("companyId");
CREATE INDEX "client_requirements_clientId_idx" ON "client_requirements"("clientId");

ALTER TABLE "client_requirements" ADD CONSTRAINT "client_requirements_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "client_requirements" ADD CONSTRAINT "client_requirements_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_requirements" ADD CONSTRAINT "client_requirements_enquiryId_fkey"
  FOREIGN KEY ("enquiryId") REFERENCES "enquiries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
