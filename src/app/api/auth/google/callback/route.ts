/**
 * GET /api/auth/google/callback
 * -----------------------------------------------------------------------------
 * Langkah 2 OAuth2 Google. Cocokkan `state` dari query vs cookie (anti-CSRF),
 * tukar `code` ke token, verifikasi `id_token` lewat JWKS Google (pakai `jose`,
 * tidak perlu dependency baru), lalu:
 *   - AuthAccount(google, sub) ketemu  -> login user terkait.
 *   - User(email) ketemu (daftar manual sebelumnya) -> tautkan otomatis
 *     (keputusan pemilik: tanpa cabut sesi lama / paksa reset sandi), set
 *     emailVerifiedAt kalau masih kosong, login.
 *   - Tidak ketemu sama sekali -> bikin User baru (passwordHash: null,
 *     emailVerifiedAt: now(), karena Google sudah verifikasi emailnya) +
 *     AuthAccount baru, login.
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { prisma } from "@/lib/db/prisma";
import { createSession } from "@/lib/server/auth";
import { recordLogin } from "@/lib/server/analytics";
import { GOOGLE_STATE_COOKIE, googleRedirectUri } from "@/app/api/auth/google/start/route";

const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

function siteOrigin(): string {
  return process.env.AUTH_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL || "https://keluhkampus.id";
}

function failureRedirect(reason: string): NextResponse {
  const url = new URL("/login", siteOrigin());
  url.searchParams.set("google_error", reason);
  return NextResponse.redirect(url, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return failureRedirect("not_configured");
  }

  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const errorParam = url.searchParams.get("error");

  const cookieStore = await cookies();
  const rawState = cookieStore.get(GOOGLE_STATE_COOKIE)?.value;
  cookieStore.delete(GOOGLE_STATE_COOKIE);

  if (errorParam) {
    return failureRedirect("denied");
  }
  if (!code || !state || !rawState) {
    return failureRedirect("invalid_state");
  }

  let redirectTarget = "/";
  try {
    const parsed = JSON.parse(rawState) as { csrf?: string; redirect?: string };
    if (!parsed.csrf || parsed.csrf !== state) {
      return failureRedirect("invalid_state");
    }
    if (typeof parsed.redirect === "string" && parsed.redirect.startsWith("/") && !parsed.redirect.startsWith("//")) {
      redirectTarget = parsed.redirect;
    }
  } catch {
    return failureRedirect("invalid_state");
  }

  let idToken: string;
  try {
    const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: googleRedirectUri(),
        grant_type: "authorization_code",
      }),
    });
    if (!tokenResp.ok) {
      return failureRedirect("token_exchange_failed");
    }
    const tokenJson = (await tokenResp.json()) as { id_token?: string };
    if (!tokenJson.id_token) {
      return failureRedirect("token_exchange_failed");
    }
    idToken = tokenJson.id_token;
  } catch (error) {
    console.error("Google OAuth token exchange failed:", error);
    return failureRedirect("token_exchange_failed");
  }

  let claims: { sub: string; email?: string; email_verified?: boolean; name?: string };
  try {
    const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: clientId,
    });
    claims = payload as typeof claims;
  } catch (error) {
    console.error("Google id_token verification failed:", error);
    return failureRedirect("invalid_token");
  }

  if (!claims.email || claims.email_verified !== true) {
    return failureRedirect("email_not_verified");
  }
  const email = claims.email.toLowerCase().trim();
  const sub = claims.sub;

  try {
    const existingAccount = await prisma.authAccount.findUnique({
      where: { provider_providerAccountId: { provider: "google", providerAccountId: sub } },
      include: { user: true },
    });

    let userId: string;
    let userEmail: string;
    let userName: string | null;
    let userRole: "USER" | "ADMIN";

    if (existingAccount) {
      userId = existingAccount.user.id;
      userEmail = existingAccount.user.email;
      userName = existingAccount.user.name;
      userRole = existingAccount.user.role;
    } else {
      const existingUser = await prisma.user.findUnique({ where: { email } });
      if (existingUser) {
        await prisma.authAccount.create({
          data: { userId: existingUser.id, provider: "google", providerAccountId: sub },
        });
        if (!existingUser.emailVerifiedAt) {
          await prisma.user.update({ where: { id: existingUser.id }, data: { emailVerifiedAt: new Date() } });
        }
        userId = existingUser.id;
        userEmail = existingUser.email;
        userName = existingUser.name;
        userRole = existingUser.role;
      } else {
        const created = await prisma.user.create({
          data: {
            email,
            passwordHash: null,
            name: claims.name || null,
            emailVerifiedAt: new Date(),
          },
        });
        await prisma.authAccount.create({
          data: { userId: created.id, provider: "google", providerAccountId: sub },
        });
        userId = created.id;
        userEmail = created.email;
        userName = created.name;
        userRole = created.role;
      }
    }

    await createSession(userId, userEmail, userName, userRole);
    await recordLogin(userId, "google");

    const redirectUrl = new URL(redirectTarget, siteOrigin());
    return NextResponse.redirect(redirectUrl, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Google OAuth login failed:", error);
    return failureRedirect("server_error");
  }
}
