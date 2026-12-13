/**
 * POST /api/auth/forgot-password
 * -----------------------------------------------------------------------------
 * Langkah 1 lupa password: kirim kode OTP ke email akun.
 *
 * Respons selalu sama (ada/tidak ada akun) supaya status akun tidak bocor.
 * Akun Google-only (tanpa password) juga boleh: alur ini sekaligus jadi cara
 * mengatur password pertama kali.
 *
 * Rate limit: per IP (di sini) + per email 1x/60 detik (di createAndSendOtp).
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

const GENERIC_MESSAGE = "Kalau email itu terdaftar, kode atur ulang password sudah dikirim.";

export async function POST(req: Request) {
  const rateLimit = enforceRateLimit(`auth-forgot-password:${clientKey(req)}`, {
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

    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (user) {
      try {
        await createAndSendOtp(email, "reset");
      } catch (error) {
        // 429 per email = kode sebelumnya baru saja dikirim dan masih berlaku → anggap terkirim.
        if (!(error instanceof ApiRequestError) || error.status !== 429) throw error;
      }
    }

    return NextResponse.json(
      { success: true, email, message: GENERIC_MESSAGE },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("API /api/auth/forgot-password failed:", error);
    return publicErrorResponse(error, "Gagal mengirim kode. Coba lagi sebentar.");
  }
}
