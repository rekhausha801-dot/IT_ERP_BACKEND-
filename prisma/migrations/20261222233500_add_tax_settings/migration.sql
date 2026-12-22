-- CreateTable
CREATE TABLE IF NOT EXISTS "tax_settings" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "gstRate" DECIMAL(5,2) NOT NULL DEFAULT 18,
    "pfRate" DECIMAL(5,2) NOT NULL DEFAULT 12,
    "esiThreshold" DECIMAL(12,2) NOT NULL DEFAULT 21000,
    "ptDefault" DECIMAL(12,2) NOT NULL DEFAULT 200,
    "tdsRate" DECIMAL(5,2) NOT NULL DEFAULT 10,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "tax_settings_companyId_key" ON "tax_settings"("companyId");

-- AddForeignKey
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tax_settings_companyId_fkey') THEN
        ALTER TABLE "tax_settings" ADD CONSTRAINT "tax_settings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
