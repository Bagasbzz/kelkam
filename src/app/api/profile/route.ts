/**
 * GET/PUT /api/profile
 * -----------------------------------------------------------------------------
 * Profil mahasiswa milik pengguna yang login (lihat src/lib/server/profile.ts).
 *   - GET → { success, profile: ProfileView | null }
 *   - PUT { ...ProfileInput } → { success, profile }
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { authenticateRequestFromCookie } from "@/lib/server/auth";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";
import { getProfile, profileInputSchema, ProfileValidationError, saveProfile } from "@/lib/server/profile";
import { enforceRateLimit, publicErrorResponse, readJsonBody } from "@/lib/server/request-guards";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET() {
  const auth = await authenticateRequestFromCookie();
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  try {
    const profile = await getProfile(auth.user.id);
    return NextResponse.json({ success: true, profile }, { headers: NO_STORE });
  } catch (error) {
    console.error("API GET /api/profile failed:", error);
    return publicErrorResponse(error, "Profil gagal dimuat.");
  }
}

export async function PUT(req: Request) {
  const auth = await authenticateRequestFromCookie();
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const limited = enforceRateLimit(`profile-save:${auth.user.id}`, { limit: 30, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;
  try {
    assertSameOriginJsonRequest(req);
    const body = await readJsonBody(req, 8 * 1024);
    const parsed = profileInputSchema.safeParse(body);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join(".") || "data";
      return NextResponse.json({ success: false, error: `Isian ${field} tidak valid.` }, { status: 400 });
    }
    const profile = await saveProfile(auth.user.id, parsed.data);
    return NextResponse.json({ success: true, profile }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ProfileValidationError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    console.error("API PUT /api/profile failed:", error);
    return publicErrorResponse(error, "Profil gagal disimpan.");
  }
}
