/**
 * POST /api/auth/reset-password
 * -----------------------------------------------------------------------------
 * Langkah 2 lupa password: { email, code, password }.
 *
 * Flow:
 *   1. Rate limit per IP (anti brute-force kode 6 digit; verifyOtp juga
 *      membatasi 5 percobaan salah per kode).
 *   2. verifyOtp() → kode cocok membuktikan pemilik email.
 *   3. Simpan hash password baru, tandai email terverifikasi (kalau belum),
 *      hapus SEMUA sesi lama akun itu (perangkat lain ikut keluar), lalu buat
 *      sesi baru supaya pengguna langsung masuk.
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { recordLogin } from "@/lib/server/analytics";
import { createSession, hashPassword } from "@/lib/server/auth";
import { verifyOtp } from "@/lib/server/email-otp";
import { enforceRateLimit, publicErrorResponse, readJsonBody } from "@/lib/server/request-guards";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";

const schema = z.object({
  email: z.string().email().max(254).transform((v) => v.toLowerCase().trim()),
  code: z.string().trim().length(6),
  password: z.string().min(8).max(200),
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
  const rateLimit = enforceRateLimit(`auth-reset-password:${clientKey(req)}`, {
    limit: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (rateLimit) return rateLimit;

  try {
    assertSameOriginJsonRequest(req);
    const body = await readJsonBody(req, 1024);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Kode harus 6 digit dan password minimal 8 karakter." },
        { status: 400 }
      );
    }
    const { email, code, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      // Sama dengan kode salah supaya status akun tidak bocor.
      return NextResponse.json({ success: false, error: REASON_MESSAGE.invalid }, { status: 400 });
    }

    const result = await verifyOtp(email, code);
    if (!result.ok) {
      return NextResponse.json({ success: false, error: REASON_MESSAGE[result.reason] }, { status: 400 });
    }

    const passwordHash = await hashPassword(password);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
      }),
      prisma.session.deleteMany({ where: { userId: user.id } }),
    ]);

    const session = await createSession(user.id, user.email, user.name, user.role);
    await recordLogin(user.id, "otp");
    return NextResponse.json(
      { success: true, user: session.user },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("API /api/auth/reset-password failed:", error);
    return publicErrorResponse(error, "Gagal mengatur password. Coba lagi sebentar.");
  }
}
