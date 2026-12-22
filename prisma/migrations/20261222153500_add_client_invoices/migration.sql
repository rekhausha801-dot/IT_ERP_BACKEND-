CREATE TABLE "client_invoices" (
    "id" TEXT NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "issueDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "taxAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "cancelledAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_invoices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "client_invoices_companyId_invoiceNumber_key" ON "client_invoices"("companyId", "invoiceNumber");
CREATE INDEX "client_invoices_companyId_idx" ON "client_invoices"("companyId");
CREATE INDEX "client_invoices_clientId_idx" ON "client_invoices"("clientId");
CREATE INDEX "client_invoices_projectId_idx" ON "client_invoices"("projectId");
CREATE INDEX "client_invoices_status_idx" ON "client_invoices"("status");

ALTER TABLE "client_invoices" ADD CONSTRAINT "client_invoices_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "client_invoices" ADD CONSTRAINT "client_invoices_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_invoices" ADD CONSTRAINT "client_invoices_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "client_payments" ADD COLUMN "invoiceId" TEXT;
CREATE INDEX "client_payments_invoiceId_idx" ON "client_payments"("invoiceId");

ALTER TABLE "client_payments" ADD CONSTRAINT "client_payments_invoiceId_fkey"
  FOREIGN KEY ("invoiceId") REFERENCES "client_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
