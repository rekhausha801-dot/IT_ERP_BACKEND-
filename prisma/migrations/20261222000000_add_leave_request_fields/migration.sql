-- Add leave_requests fields for durationType, documentName, documentPath, emergencyContact, rejectReason, reviewedAt
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "durationType" TEXT NOT NULL DEFAULT 'Full Day';
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "documentName" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "documentPath" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "emergencyContact" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "rejectReason" TEXT;
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3);
