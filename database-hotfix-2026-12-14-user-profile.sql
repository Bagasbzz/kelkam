-- Hotfix manual: migrasi 20261214000000_user_profile (profil mahasiswa untuk konteks AI dan sampul).
-- cPanel -> phpPgAdmin -> database keluhkam_kamp -> SQL -> tempel -> Execute. Idempotent.
-- WAJIB dijalankan SEBELUM deploy kode profil (aman dijalankan selagi versi lama berjalan).
BEGIN;

CREATE TABLE IF NOT EXISTS "user_profiles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "full_name" TEXT,
    "student_id" TEXT,
    "campus_slug" TEXT,
    "campus_name" TEXT,
    "custom_logo_file_id" TEXT,
    "faculty" TEXT,
    "program" TEXT,
    "degree" TEXT,
    "semester" INTEGER,
    "entry_year" INTEGER,
    "advisor" TEXT,
    "research_interest" TEXT,
    "citation_style" TEXT,
    "writing_style" TEXT,
    "ai_notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_profiles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_profiles_user_id_key" ON "user_profiles"("user_id");

DO $$ BEGIN
  ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
SELECT md5(random()::text || clock_timestamp()::text), 'manual-hotfix', now(), '20261214000000_user_profile', NULL, NULL, now(), 1
WHERE NOT EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE migration_name = '20261214000000_user_profile');

COMMIT;
