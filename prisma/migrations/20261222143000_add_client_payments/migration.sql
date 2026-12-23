CREATE TABLE "client_payments" (
    "id" TEXT NOT NULL,
    "paymentCode" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "invoiceNumber" TEXT,
    "amountReceived" DECIMAL(12,2) NOT NULL,
    "advanceAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "paymentDate" DATE NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "referenceNumber" TEXT,
    "status" TEXT NOT NULL,
    "remarks" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_payments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "client_payments_companyId_paymentCode_key" ON "client_payments"("companyId", "paymentCode");
CREATE INDEX "client_payments_companyId_idx" ON "client_payments"("companyId");
CREATE INDEX "client_payments_clientId_idx" ON "client_payments"("clientId");
CREATE INDEX "client_payments_projectId_idx" ON "client_payments"("projectId");
CREATE INDEX "client_payments_status_idx" ON "client_payments"("status");

ALTER TABLE "client_payments" ADD CONSTRAINT "client_payments_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "client_payments" ADD CONSTRAINT "client_payments_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_payments" ADD CONSTRAINT "client_payments_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
