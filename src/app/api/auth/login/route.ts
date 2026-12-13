/**
 * POST /api/auth/login
 * -----------------------------------------------------------------------------
 * Autentikasi user dengan email + password.
 *
 * Flow:
 *   1. Rate limit per IP (anti-brute-force, limit lebih longgar dari register
 *      karena user legitimate kadang salah ketik password).
 *   2. Validasi payload (zod).
 *   3. Cari user by email.
 *   4. Verify password hash dengan argon2.verify() (null hash = akun Google-only).
 *   5. Kalau emailVerifiedAt masih null (akun lama sebelum fitur OTP, atau belum
 *      selesai verifikasi register) → kirim OTP, balas needsVerification (BELUM
 *      bikin sesi). User lanjut ke /api/auth/verify-otp dengan email yang sama.
 *   6. Kalau sudah verified → buat session JWT + cookie seperti biasa.
 *
 * Response shape:
 *   - 200 { success: true, user }
 *   - 200 { success: false, needsVerification: true, email, error }, perlu OTP dulu
 *   - 400 { success: false, error }, payload invalid
 *   - 401 { success: false, error }, email/password salah (sengaja generik
 *     supaya tidak bocorin "email ada tapi password salah")
 *   - 429, rate limit
 *   - 500, server error
 *
 * Keamanan:
 *   - Pesan error 401 TIDAK membedakan antara "email tidak ditemukan" vs
 *     "password salah", anti-enumeration.
 *   - Argon2.verify() constant-time comparison.
 *   - Log percobaan login ada di Prisma session row (lihat auth.ts createSession).
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { recordLogin } from "@/lib/server/analytics";
import { createSession, verifyPassword } from "@/lib/server/auth";
import { createAndSendOtp } from "@/lib/server/email-otp";
import { ApiRequestError, enforceRateLimit, publicErrorResponse, readJsonBody } from "@/lib/server/request-guards";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";

/** Schema input, email otomatis di-lowercase + trim. */
const loginSchema = z.object({
  email: z.string().email().max(254).transform((v) => v.toLowerCase().trim()),
  password: z.string().min(1).max(200),
});

function clientKey(req: Request) {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || req.headers.get("x-real-ip") || "unknown").slice(0, 100);
}

export async function POST(req: Request) {
  const rateLimit = enforceRateLimit(`auth-login:${clientKey(req)}`, {
    limit: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (rateLimit) return rateLimit;

  try {
    assertSameOriginJsonRequest(req);
    const body = await readJsonBody(req, 4096);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Email atau password tidak valid." },
        { status: 400 }
      );
    }
    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      // Pesan identik dengan password-salah case di bawah supaya tidak bocor.
      return NextResponse.json(
        { success: false, error: "Email atau password salah." },
        { status: 401 }
      );
    }

    // argon2.verify() aman dari timing attack. passwordHash null (akun Google-only) → selalu false.
    const ok = await verifyPassword(user.passwordHash, password);
    if (!ok) {
      return NextResponse.json(
        {
          success: false,
          error: user.passwordHash
            ? "Email atau password salah."
            : "Akun ini terdaftar lewat Google. Masuk dengan tombol Google, atau pakai Lupa password untuk membuat password.",
        },
        { status: 401 }
      );
    }

    if (!user.emailVerifiedAt) {
      try {
        await createAndSendOtp(email);
      } catch (error) {
        // 429 = kode sebelumnya masih berlaku (baru saja dikirim) — tetap anggap "terkirim".
        if (!(error instanceof ApiRequestError) || error.status !== 429) throw error;
      }
      return NextResponse.json(
        {
          success: false,
          needsVerification: true,
          email,
          error: "Email kamu belum diverifikasi. Kode OTP sudah dikirim ke email kamu.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const session = await createSession(user.id, user.email, user.name, user.role);
    await recordLogin(user.id, "password");
    return NextResponse.json(
      { success: true, user: session.user },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("API /api/auth/login failed:", error);
    return publicErrorResponse(error, "Masuk gagal. Coba lagi sebentar.");
  }
}
