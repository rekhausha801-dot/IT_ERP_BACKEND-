ALTER TABLE "projects" ADD COLUMN "isArchived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "projects" ADD COLUMN "archivedAt" TIMESTAMP(3);
CREATE INDEX "projects_isArchived_idx" ON "projects"("isArchived");
