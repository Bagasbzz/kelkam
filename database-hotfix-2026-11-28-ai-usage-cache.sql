-- Hotfix manual: migrasi 20261128000000_ai_usage_cache (catat token cache, ID run, dan nomor langkah agent).
-- cPanel -> phpPgAdmin -> database keluhkam_kamp -> SQL -> tempel -> Execute. Idempotent.
-- Selama belum dijalankan, ai_usage tetap dicatat dengan kolom lama (input/output) saja.
BEGIN;

-- AlterTable
ALTER TABLE "ai_usage" ADD COLUMN IF NOT EXISTS "cache_read_tokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ai_usage" ADD COLUMN IF NOT EXISTS "cache_write_tokens" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ai_usage" ADD COLUMN IF NOT EXISTS "run_id" TEXT;
ALTER TABLE "ai_usage" ADD COLUMN IF NOT EXISTS "step" INTEGER;
ALTER TABLE "ai_usage" ADD COLUMN IF NOT EXISTS "usage_raw" JSONB;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ai_usage_run_id_idx" ON "ai_usage"("run_id");

INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
SELECT md5(random()::text || clock_timestamp()::text), 'manual-hotfix', now(), '20261128000000_ai_usage_cache', NULL, NULL, now(), 1
WHERE NOT EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE migration_name = '20261128000000_ai_usage_cache');

COMMIT;
