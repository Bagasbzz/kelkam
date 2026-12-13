/**
 * POST /api/auth/verify-otp
 * -----------------------------------------------------------------------------
 * Verifikasi kode OTP yang dikirim lewat email (setelah register ATAU setelah
 * login yang kena gate "emailVerifiedAt belum ada").
 *
 * Flow:
 *   1. Rate limit per IP+email (anti brute-force 6-digit code).
 *   2. Validasi payload (zod).
 *   3. verifyOtp() cek kode vs row terbaru di tabel email_otps.
 *   4. Kalau cocok: tandai user.emailVerifiedAt (no-op kalau sudah terisi),
 *      buat session JWT + cookie seperti login biasa.
 *
 * Response shape:
 *   - 200 { success: true, user }
 *   - 400 { success: false, error }, kode salah/kedaluwarsa/habis percobaan
 *   - 404 { success: false, error }, email tidak terdaftar (jarang terjadi,
 *     hanya kalau user skip alur normal)
 *   - 429, rate limit
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { recordLogin } from "@/lib/server/analytics";
import { createSession } from "@/lib/server/auth";
import { verifyOtp } from "@/lib/server/email-otp";
import { enforceRateLimit, publicErrorResponse, readJsonBody } from "@/lib/server/request-guards";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";

const schema = z.object({
  email: z.string().email().max(254).transform((v) => v.toLowerCase().trim()),
  code: z.string().trim().length(6),
});

function clientKey(req: Request) {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || req.headers.get("x-real-ip") || "unknown").slice(0, 100);
}

const REASON_MESSAGE: Record<string, string> = {
  invalid: "Kode salah. Coba lagi.",
  expired: "Kode sudah kedaluwarsa. Minta kode baru.",
  too_many: "Terlalu banyak percobaan salah. Minta kode baru.",
};

export async function POST(req: Request) {
  const rateLimit = enforceRateLimit(`auth-verify-otp:${clientKey(req)}`, {
    limit: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (rateLimit) return rateLimit;

  try {
    assertSameOriginJsonRequest(req);
    const body = await readJsonBody(req, 1024);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Kode tidak valid." }, { status: 400 });
    }
    const { email, code } = parsed.data;

    const result = await verifyOtp(email, code);
    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: REASON_MESSAGE[result.reason] },
        { status: 400 }
      );
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return NextResponse.json(
        { success: false, error: "Akun tidak ditemukan. Daftar ulang." },
        { status: 404 }
      );
    }

    if (!user.emailVerifiedAt) {
      await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    }

    const session = await createSession(user.id, user.email, user.name, user.role);
    await recordLogin(user.id, "otp");
    return NextResponse.json(
      { success: true, user: session.user },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("API /api/auth/verify-otp failed:", error);
    return publicErrorResponse(error, "Verifikasi gagal. Coba lagi sebentar.");
  }
}
