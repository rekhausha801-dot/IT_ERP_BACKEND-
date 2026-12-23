-- AlterTable
ALTER TABLE "client_invoices"
  ADD COLUMN "collectionOwner" TEXT,
  ADD COLUMN "followUpNotes" TEXT;
