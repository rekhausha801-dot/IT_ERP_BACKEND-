-- AlterTable
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "branchId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "users_branchId_idx" ON "users"("branchId");

-- AddForeignKey
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_branchId_fkey') THEN
        ALTER TABLE "users" ADD CONSTRAINT "users_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
