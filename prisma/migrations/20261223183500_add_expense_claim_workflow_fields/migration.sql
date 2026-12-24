-- CreateEnum
CREATE TYPE "ExpenseClaimStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REIMBURSED');

-- AlterTable
ALTER TABLE "expense_claims"
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "approvedByUserId" TEXT,
  ADD COLUMN "claimCode" TEXT NOT NULL,
  ADD COLUMN "createdByUserId" TEXT NOT NULL,
  ADD COLUMN "paidAt" TIMESTAMP(3),
  ADD COLUMN "paidByUserId" TEXT,
  ADD COLUMN "receiptNumber" TEXT,
  ADD COLUMN "rejectedAt" TIMESTAMP(3),
  ADD COLUMN "rejectedByUserId" TEXT,
  ADD COLUMN "rejectionReason" TEXT,
  ADD COLUMN "remarks" TEXT,
  DROP COLUMN "status",
  ADD COLUMN "status" "ExpenseClaimStatus" NOT NULL DEFAULT 'PENDING';

-- CreateIndex
CREATE UNIQUE INDEX "expense_claims_companyId_claimCode_key" ON "expense_claims"("companyId", "claimCode");
