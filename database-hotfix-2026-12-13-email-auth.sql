-- Hotfix manual: migrasi 20261213000000_email_auth (verifikasi OTP email + login Google).
-- cPanel -> phpPgAdmin -> database keluhkam_kamp -> SQL -> tempel -> Execute. Idempotent.
-- Selama belum dijalankan: register/login baru akan error (kolom email_verified_at belum ada),
-- jadi WAJIB dijalankan bareng deploy kode ini, bukan belakangan.
BEGIN;

-- AlterTable: password_hash jadi nullable (akun Google-only tidak punya password).
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMP(3);
-- Akun ADMIN dianggap sudah terverifikasi supaya pemilik tidak terkunci kalau SMTP bermasalah.
-- Akun USER lama tetap NULL: login berikutnya diminta kode OTP ke email lamanya.
UPDATE "users" SET "email_verified_at" = now() WHERE "role" = 'ADMIN' AND "email_verified_at" IS NULL;

-- CreateTable
CREATE TABLE IF NOT EXISTS "auth_accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_account_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_accounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "email_otps" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumed_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_otps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "auth_accounts_provider_provider_account_id_key" ON "auth_accounts"("provider", "provider_account_id");
CREATE INDEX IF NOT EXISTS "auth_accounts_user_id_idx" ON "auth_accounts"("user_id");
CREATE INDEX IF NOT EXISTS "email_otps_email_created_at_idx" ON "email_otps"("email", "created_at");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
SELECT md5(random()::text || clock_timestamp()::text), 'manual-hotfix', now(), '20261213000000_email_auth', NULL, NULL, now(), 1
WHERE NOT EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE migration_name = '20261213000000_email_auth');

COMMIT;
