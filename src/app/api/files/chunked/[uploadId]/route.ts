/**
 * /api/files/chunked/{uploadId}
 *   PUT ?offset=N  body: potongan mentah (application/octet-stream, maks. UPLOAD_CHUNK_BYTES)
 *        → { success, data: { received, size } }; 409 berisi `received` bila harus melanjutkan dari posisi lain.
 *   POST            → satukan menjadi FileUpload: { success, data: { fileId, sha256, size, mime, name } }
 *   DELETE          → batalkan unggahan.
 */
import { NextResponse } from "next/server";
import { authenticateRequestFromCookie } from "@/lib/server/auth";
import { assertSameOriginRequest } from "@/lib/server/csrf-origin";
import { ApiRequestError, enforceRateLimit, publicErrorResponse } from "@/lib/server/request-guards";
import { appendChunk, cancelChunkedUpload, finishChunkedUpload } from "@/lib/storage/chunked-upload";
import { UPLOAD_CHUNK_BYTES } from "@/lib/file-limits";

export const runtime = "nodejs";
export const maxDuration = 120;

type Ctx = { params: Promise<{ uploadId: string }> };
const NO_STORE = { "Cache-Control": "private, no-store" };

function errorResponse(error: unknown, fallback: string) {
  const received = (error as { received?: unknown })?.received;
  if (error instanceof ApiRequestError && typeof received === "number") {
    return NextResponse.json({ success: false, error: error.publicMessage, received }, { status: error.status, headers: NO_STORE });
  }
  return publicErrorResponse(error, fallback);
}

export async function PUT(req: Request, context: Ctx) {
  const auth = await authenticateRequestFromCookie();
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  // 100 MB / 6 MB ≈ 17 potongan per file; 10 file sekaligus + kirim ulang tetap cukup.
  const limited = enforceRateLimit(`files-chunked-put:${auth.user.id}`, { limit: 600, windowMs: 10 * 60 * 1000 });
  if (limited) return limited;
  try {
    assertSameOriginRequest(req);
    const length = Number(req.headers.get("content-length") || 0);
    if (length > UPLOAD_CHUNK_BYTES) throw new ApiRequestError(413, "Potongan melebihi ukuran yang diizinkan.");
    const { uploadId } = await context.params;
    const offset = Number(new URL(req.url).searchParams.get("offset"));
    const data = await appendChunk(auth.user.id, uploadId, offset, req.body);
    return NextResponse.json({ success: true, data }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error, "Gagal mengunggah potongan file.");
  }
}

export async function POST(req: Request, context: Ctx) {
  const auth = await authenticateRequestFromCookie();
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  try {
    assertSameOriginRequest(req);
    const { uploadId } = await context.params;
    const saved = await finishChunkedUpload(auth.user.id, uploadId);
    return NextResponse.json({
      success: true,
      data: { fileId: saved.id, sha256: saved.sha256, deduplicated: saved.deduplicated, size: saved.size, mime: saved.mime, name: saved.name },
    }, { headers: NO_STORE });
  } catch (error) {
    console.error("API /api/files/chunked finish failed:", error);
    return errorResponse(error, "Gagal menyatukan file.");
  }
}

export async function DELETE(req: Request, context: Ctx) {
  const auth = await authenticateRequestFromCookie();
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  try {
    assertSameOriginRequest(req);
    const { uploadId } = await context.params;
    await cancelChunkedUpload(auth.user.id, uploadId);
    return NextResponse.json({ success: true }, { headers: NO_STORE });
  } catch (error) {
    return publicErrorResponse(error, "Gagal membatalkan unggahan.");
  }
}
