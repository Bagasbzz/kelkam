/**
 * GET /api/auth/google/start
 * -----------------------------------------------------------------------------
 * Langkah 1 OAuth2 Google (Authorization Code flow, server-side redirect —
 * TIDAK pakai Google Identity Services JS SDK, jadi tidak perlu ubah CSP
 * script-src). Link biasa, bukan form (lihat tombol "Masuk dengan Google" di
 * src/app/login/page.tsx) supaya tidak kena CSP `form-action 'self'`.
 *
 * Flow:
 *   1. Generate token CSRF random, simpan di cookie httpOnly 5 menit (dicocokkan
 *      di callback — anti "authorization code injection").
 *   2. ?redirect= (opsional, path internal tujuan setelah login) ikut disimpan
 *      di cookie yang sama, dibaca lagi di callback.
 *   3. Redirect ke accounts.google.com dengan client_id, redirect_uri, scope,
 *      state.
 *
 * ENVIRONMENT VARIABLES:
 *   - GOOGLE_CLIENT_ID (wajib, kalau kosong → 503 dengan pesan jelas)
 *   - NEXT_PUBLIC_SITE_URL / AUTH_ORIGIN (dipakai untuk redirect_uri)
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import crypto from "node:crypto";

export const GOOGLE_STATE_COOKIE = "keluhkampus_google_state";
const COOKIE_SECURE = process.env.AUTH_COOKIE_SECURE !== "false";

function siteOrigin(): string {
  return process.env.AUTH_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL || "https://keluhkampus.id";
}

export function googleRedirectUri(): string {
  return `${siteOrigin()}/api/auth/google/callback`;
}

export async function GET(req: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json(
      { success: false, error: "Login Google belum diaktifkan di server ini." },
      { status: 503 }
    );
  }

  const url = new URL(req.url);
  const redirectTarget = url.searchParams.get("redirect") || "/";
  const safeRedirect = redirectTarget.startsWith("/") && !redirectTarget.startsWith("//") ? redirectTarget : "/";

  const csrf = crypto.randomBytes(24).toString("base64url");
  const cookieStore = await cookies();
  cookieStore.set(GOOGLE_STATE_COOKIE, JSON.stringify({ csrf, redirect: safeRedirect }), {
    httpOnly: true,
    secure: COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
    maxAge: 5 * 60,
  });

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", googleRedirectUri());
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", csrf);
  authUrl.searchParams.set("prompt", "select_account");

  return NextResponse.redirect(authUrl, { headers: { "Cache-Control": "no-store" } });
}
