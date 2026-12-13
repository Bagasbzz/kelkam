/**
 * POST /api/auth/register
 * -----------------------------------------------------------------------------
 * Mendaftarkan akun baru (email + password).
 *
 * Flow:
 *   1. Rate limit per IP (anti-spam, anti-credential-stuffing).
 *   2. Validasi payload dengan zod (email format, panjang password).
 *   3. Cek apakah email sudah terdaftar → 409 kalau iya.
 *   4. Hash password dengan argon2id (lihat src/lib/server/auth.ts).
 *   5. Insert user ke tabel `users` (emailVerifiedAt masih null).
 *   6. Kirim kode OTP ke email (lihat src/lib/server/email-otp.ts).
 *      Sesi BELUM dibuat di sini — baru dibuat setelah /api/auth/verify-otp sukses.
 *
 * Response shape:
 *   - 200 { success: true, needsVerification: true, email }
 *   - 400 { success: false, error }, validasi gagal
 *   - 409 { success: false, error }, email sudah ada
 *   - 429 { success: false, error }, rate limit (otomatis dari enforceRateLimit)
 *   - 500 { success: false, error }, server error (DB down, dll)
 *
 * Catatan:
 *   - Password di-hash dengan argon2id, BUKAN bcrypt/MD5/SHA (lihat auth.ts).
 *   - Rate limit pakai clientKey() yang ambil dari x-forwarded-for / x-real-ip.
 *     Di balik reverse proxy JKC, x-forwarded-for sudah di-set oleh Apache.
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { hashPassword } from "@/lib/server/auth";
import { createAndSendOtp } from "@/lib/server/email-otp";
import { ApiRequestError, enforceRateLimit, publicErrorResponse, readJsonBody } from "@/lib/server/request-guards";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";

/** Schema input, semua field di-sanitize otomatis oleh zod (lowercase + trim email). */
const registerSchema = z.object({
  email: z.string().email().max(254).transform((v) => v.toLowerCase().trim()),
  password: z.string().min(8).max(200),
  name: z.string().min(1).max(100).optional(),
});

/** Identitas pembeda untuk rate limiter. Dipakai supaya user yang sama gabung IP share. */
function clientKey(req: Request) {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || req.headers.get("x-real-ip") || "unknown").slice(0, 100);
}

export async function POST(req: Request) {
  // Rate limit: 5 percobaan per 10 menit per IP.
  const rateLimit = enforceRateLimit(`auth-register:${clientKey(req)}`, {
    limit: 5,
    windowMs: 10 * 60 * 1000,
  });
  if (rateLimit) return rateLimit;

  try {
    assertSameOriginJsonRequest(req);
    const body = await readJsonBody(req, 4096);
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Email tidak valid atau password minimal 8 karakter." },
        { status: 400 }
      );
    }
    const { email, password, name } = parsed.data;

    // Kalau email sudah ada, kasih 409 (bukan 200 diam-diam) supaya UI bisa arahkan ke login.
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { success: false, error: "Email sudah terdaftar. Silakan masuk." },
        { status: 409 }
      );
    }

    // argon2id dengan default cost, produksi-ready.
    const passwordHash = await hashPassword(password);
    await prisma.user.create({
      data: { email, passwordHash, name: name || null },
      select: { id: true },
    });

    // Sesi belum dibuat: wajib verifikasi OTP dulu (lihat /api/auth/verify-otp).
    try {
      await createAndSendOtp(email);
    } catch (error) {
      // Rate-limit 429 di sini berarti ada percobaan register ganda super cepat (jarang
      // terjadi, baru saja insert user) — tetap anggap kode "sudah terkirim", jangan
      // bikin user bingung dengan error. Kegagalan lain (mis. Resend down) tetap dilempar.
      if (!(error instanceof ApiRequestError) || error.status !== 429) throw error;
    }

    return NextResponse.json(
      { success: true, needsVerification: true, email },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("API /api/auth/register failed:", error);
    return publicErrorResponse(error, "Pendaftaran gagal. Coba lagi sebentar.");
  }
}

