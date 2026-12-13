/**
 * src/lib/server/email-otp.ts
 * -----------------------------------------------------------------------------
 * Kode OTP verifikasi email (register baru ATAU user lama yang belum pernah
 * verifikasi emailnya — `User.emailVerifiedAt` masih null).
 *
 * Disimpan per `email` (bukan userId) di tabel `email_otps` supaya satu
 * mekanisme dipakai baik sebelum maupun sesudah baris User ada.
 * Kode 6 digit, di-hash (sha256) sebelum disimpan — kode asli hanya ada di
 * email yang dikirim, tidak pernah di DB.
 *
 * Dipakai oleh:
 *   - POST /api/auth/register (kirim OTP setelah user dibuat)
 *   - POST /api/auth/login (kirim OTP kalau emailVerifiedAt masih null)
 *   - POST /api/auth/resend-otp (kirim ulang, user minta manual)
 *   - POST /api/auth/verify-otp (verifikasi kode)
 *   - POST /api/auth/forgot-password + /api/auth/reset-password (lupa password;
 *     kode yang sama membuktikan pemilik email, jadi tidak perlu kolom tujuan terpisah)
 * -----------------------------------------------------------------------------
 */

import crypto from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { sendOtpEmail, type OtpEmailKind } from "@/lib/server/email";
import { ApiRequestError, enforceRateLimit } from "@/lib/server/request-guards";

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
/** Jeda minimum antar pengiriman kode ke email yang sama (anti spam ke inbox orang). */
const RESEND_COOLDOWN_MS = 60 * 1000;

function hashCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

function generateCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

/**
 * Generate kode baru, simpan, kirim email.
 * @throws ApiRequestError(429) kalau dipanggil terlalu sering untuk email yang sama
 *         (kemungkinan besar kode sebelumnya masih berlaku, caller boleh anggap
 *         "sudah terkirim" dan tidak perlu menampilkan error ke user — lihat
 *         pemakaian di route register/login).
 */
export async function createAndSendOtp(email: string, kind: OtpEmailKind = "verify"): Promise<void> {
  const limited = enforceRateLimit(`otp-send:${email}`, { limit: 1, windowMs: RESEND_COOLDOWN_MS });
  if (limited) throw new ApiRequestError(429, "Tunggu sebentar sebelum minta kode baru.");

  const code = generateCode();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);
  await prisma.emailOtp.create({ data: { email, codeHash: hashCode(code), expiresAt } });
  await sendOtpEmail(email, code, kind);
}

export type VerifyOtpResult =
  | { ok: true }
  | { ok: false; reason: "invalid" | "expired" | "too_many" };

/**
 * Cek kode OTP terhadap row terbaru yang belum dipakai untuk email ini.
 * Kode salah → attempts++ (max 5x lalu dianggap habis, user harus minta kode baru).
 * Tidak melempar error untuk kode salah/expired — caller tampilkan pesan dari `reason`.
 */
export async function verifyOtp(email: string, code: string): Promise<VerifyOtpResult> {
  const row = await prisma.emailOtp.findFirst({
    where: { email, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!row) return { ok: false, reason: "invalid" };
  if (row.attempts >= MAX_ATTEMPTS) return { ok: false, reason: "too_many" };
  if (row.expiresAt < new Date()) return { ok: false, reason: "expired" };

  if (row.codeHash !== hashCode(code.trim())) {
    await prisma.emailOtp.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return { ok: false, reason: "invalid" };
  }

  await prisma.emailOtp.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
  return { ok: true };
}
