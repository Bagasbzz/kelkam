-- AlterTable
ALTER TABLE "ai_usage" ADD COLUMN "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "cache_write_tokens" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "run_id" TEXT,
ADD COLUMN "step" INTEGER,
ADD COLUMN "usage_raw" JSONB;

-- CreateIndex
CREATE INDEX "ai_usage_run_id_idx" ON "ai_usage"("run_id");
