/**
 * POST /api/files/chunked  { name, size, type }
 * Mulai unggahan berpotongan untuk file bahan besar (s.d. 100 MB). Lihat src/lib/storage/chunked-upload.ts.
 * Respons: { success, data: { uploadId, chunkBytes } }. Potongan dikirim ke PUT /api/files/chunked/{uploadId}.
 */
import { NextResponse } from "next/server";
import { authenticateRequestFromCookie } from "@/lib/server/auth";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";
import { enforceRateLimit, publicErrorResponse, readJsonBody } from "@/lib/server/request-guards";
import { startChunkedUpload } from "@/lib/storage/chunked-upload";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const auth = await authenticateRequestFromCookie();
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  const limited = enforceRateLimit(`files-chunked-start:${auth.user.id}`, { limit: 30, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;
  try {
    assertSameOriginJsonRequest(req);
    const body = await readJsonBody<{ name?: unknown; size?: unknown; type?: unknown }>(req, 4 * 1024);
    const data = await startChunkedUpload(auth.user.id, { ...body, allowVideo: false });
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return publicErrorResponse(error, "Gagal memulai unggahan.");
  }
}
