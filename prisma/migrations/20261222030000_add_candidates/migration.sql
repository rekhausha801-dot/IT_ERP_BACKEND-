CREATE TABLE IF NOT EXISTS "candidates" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "position" TEXT NOT NULL,
  "department" TEXT NOT NULL,
  "experience" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "expectedCtc" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "phone" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "stage" TEXT NOT NULL DEFAULT 'Applied',
  "rating" INTEGER NOT NULL DEFAULT 80,
  "employeeId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "candidates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "candidates_companyId_email_position_key" ON "candidates"("companyId", "email", "position");
CREATE INDEX IF NOT EXISTS "candidates_companyId_stage_idx" ON "candidates"("companyId", "stage");
