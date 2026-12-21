-- AlterTable
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "projectType" TEXT,
ADD COLUMN IF NOT EXISTS "category" TEXT;
