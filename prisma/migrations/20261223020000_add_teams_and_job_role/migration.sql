CREATE TABLE "teams" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "teamLeaderId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "teams_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "teams_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "teams_teamLeaderId_fkey" FOREIGN KEY ("teamLeaderId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "teams_companyId_name_key" ON "teams"("companyId", "name");
CREATE UNIQUE INDEX "teams_teamLeaderId_key" ON "teams"("teamLeaderId");
CREATE INDEX "teams_companyId_idx" ON "teams"("companyId");

ALTER TABLE "employees" ADD COLUMN "teamId" TEXT;
ALTER TABLE "employees" ADD COLUMN "jobRole" TEXT;
CREATE INDEX "employees_teamId_idx" ON "employees"("teamId");

ALTER TABLE "employees"
  ADD CONSTRAINT "employees_teamId_fkey"
  FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "teams" ("id", "companyId", "name")
SELECT gen_random_uuid()::text, "companyId", TRIM("teamAssignment")
FROM "employees"
WHERE "teamAssignment" IS NOT NULL AND TRIM("teamAssignment") <> ''
GROUP BY "companyId", TRIM("teamAssignment")
ON CONFLICT ("companyId", "name") DO NOTHING;

UPDATE "employees" e
SET "teamId" = t."id"
FROM "teams" t
WHERE e."companyId" = t."companyId"
  AND e."teamAssignment" IS NOT NULL
  AND TRIM(e."teamAssignment") = t."name";
