ALTER TABLE "attendances"
  ADD COLUMN "otStatus" TEXT,
  ADD COLUMN "otApprovedBy" TEXT,
  ADD COLUMN "otApprovedAt" TIMESTAMP(3);
