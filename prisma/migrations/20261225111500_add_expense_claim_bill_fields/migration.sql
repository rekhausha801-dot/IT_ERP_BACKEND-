ALTER TABLE "expense_claims"
  ADD COLUMN "billFileName" TEXT,
  ADD COLUMN "billFilePath" TEXT,
  ADD COLUMN "billMimeType" TEXT,
  ADD COLUMN "billFileSize" INTEGER;
