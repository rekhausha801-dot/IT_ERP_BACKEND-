ALTER TABLE "notifications" ADD COLUMN "link" TEXT;
ALTER TABLE "tasks" ADD COLUMN "overdueNotifiedAt" TIMESTAMP(3);
