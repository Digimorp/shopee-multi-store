-- T-013 batch 25: label upload (Utama / On Proses + periode). Kolom opsional, tanpa backfill.
ALTER TABLE "upload_logs" ADD COLUMN "kind" TEXT;
ALTER TABLE "upload_logs" ADD COLUMN "periodKey" TEXT;
ALTER TABLE "income_imports" ADD COLUMN "kind" TEXT;
ALTER TABLE "income_imports" ADD COLUMN "periodKey" TEXT;
