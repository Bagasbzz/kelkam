/**
 * POST /api/auth/resend-otp
 * -----------------------------------------------------------------------------
 * Kirim ulang kode OTP secara manual (tombol "Kirim ulang kode" di layar
 * verifikasi). Tidak butuh password — hanya email — jadi respons SENGAJA
 * generik (tidak membedakan "email tidak ada" vs "sudah terverifikasi") untuk
 * anti-enumeration, sama seperti pesan error di /api/auth/login.
 *
 * Rate limit dobel: per IP (anti bot) DAN per email (di dalam createAndSendOtp,
 * anti spam ke satu inbox) — gabungan ini cukup untuk endpoint tanpa auth.
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { createAndSendOtp } from "@/lib/server/email-otp";
import { ApiRequestError, enforceRateLimit, publicErrorResponse, readJsonBody } from "@/lib/server/request-guards";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";

const schema = z.object({
  email: z.string().email().max(254).transform((v) => v.toLowerCase().trim()),
});

function clientKey(req: Request) {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || req.headers.get("x-real-ip") || "unknown").slice(0, 100);
}

const GENERIC_MESSAGE = "Kalau email itu terdaftar dan belum terverifikasi, kode baru sudah dikirim.";

export async function POST(req: Request) {
  const rateLimit = enforceRateLimit(`auth-resend-otp:${clientKey(req)}`, {
    limit: 5,
    windowMs: 10 * 60 * 1000,
  });
  if (rateLimit) return rateLimit;

  try {
    assertSameOriginJsonRequest(req);
    const body = await readJsonBody(req, 512);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Email tidak valid." }, { status: 400 });
    }
    const { email } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email }, select: { emailVerifiedAt: true } });
    if (user && !user.emailVerifiedAt) {
      try {
        await createAndSendOtp(email);
      } catch (error) {
        // Rate-limit per email (429) di sini berarti kode sebelumnya masih baru → abaikan diam-diam.
        if (!(error instanceof ApiRequestError) || error.status !== 429) throw error;
      }
    }

    // Respons sama persis baik email ada/tidak/sudah verified, supaya tidak bocor status akun.
    return NextResponse.json({ success: true, message: GENERIC_MESSAGE });
  } catch (error) {
    console.error("API /api/auth/resend-otp failed:", error);
    return publicErrorResponse(error, "Gagal mengirim ulang kode. Coba lagi sebentar.");
  }
}
