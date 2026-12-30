-- AlterTable
ALTER TABLE "client_invoices" ADD COLUMN IF NOT EXISTS "nextPaymentDate" DATE;
