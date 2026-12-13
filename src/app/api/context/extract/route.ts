/**
 * POST /api/context/extract
 * -----------------------------------------------------------------------------
 * Upload & extract text dari berbagai format file bahan (Studio/Laporan):
 *   - Dokumen: PDF, DOCX, PPTX, XLSX, ZIP, teks/kode
 *   - Gambar : PNG/JPEG/WebP/GIF → deskripsi + OCR via model vision
 * Logika ekstraksi ada di src/lib/server/extract-text.ts & extract-image.ts.
 *
 * Flow:
 *   1. Auth + rate limit (24 per 10 menit, extraction mahal).
 *   2a. JSON { fileId }: file besar yang sudah diunggah berpotongan (/api/files/chunked, s.d. 100 MB).
 *   2b. Multipart (lama): validasi size & nama (12 MB user; admin lebih longgar).
 *   3. Ekstrak via lib (gambar dideteksi dari magic bytes, bukan ekstensi saja).
 *   4. Multipart: save file ke disk (SHA256 dedup) hanya bila ekstraksi sukses.
 *
 * Response: 200 { success, data: { title, fileName, kind, content, charCount, fileId, sha256 } }
 *   400 nama/sensitif · 413 terlalu besar · 415 format · 422 tanpa teks · 429 rate limit
 * -----------------------------------------------------------------------------
 */

import { NextResponse } from "next/server";
import { authenticateRequestFromCookie } from "@/lib/server/auth";
import {
  ApiRequestError,
  enforceRateLimit,
  publicErrorResponse,
  readJsonBody,
} from "@/lib/server/request-guards";
import { prisma } from "@/lib/db/prisma";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";
import { isSensitivePath } from "@/lib/security/redact-secrets";
import { BLOCKED_FILE_MESSAGE, isBlockedFileName, resolveMime } from "@/lib/security/file-types";
import { readUpload, saveUpload } from "@/lib/storage/upload";
import { extractTextFromBuffer, TEXT_EXTENSIONS } from "@/lib/server/extract-text";
import { extractImageText, IMAGE_EXTENSIONS_RE, isSupportedImage } from "@/lib/server/extract-image";
import { MAX_FILE_BYTES, MAX_MATERIAL_FILE_BYTES } from "@/lib/file-limits";
import { runWithAiOwner } from "@/lib/server/ai-budget";

export const maxDuration = 90;
export const runtime = "nodejs";

const MAX_TEXT_FILE_BYTES = 4 * 1024 * 1024;
/**
 * Admin boleh file bahan lebih besar. Tetap ada plafon karena file dibaca utuh
 * ke memori untuk ekstraksi (multipart, bukan streaming).
 */
const MAX_ADMIN_FILE_BYTES = 50 * 1024 * 1024;

export async function POST(req: Request) {
  const auth = await authenticateRequestFromCookie();
  if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });

  // 10 lampiran per pesan harus bisa dibaca sekaligus.
  const rateLimit = enforceRateLimit(`context-extract:${auth.user.id}`, {
    limit: 24,
    windowMs: 10 * 60 * 1000,
  });
  if (rateLimit) return rateLimit;

  try {
    const isAdmin = auth.user.role === "ADMIN";
    let name: string;
    let declaredType: string;
    let buffer: Buffer;
    /** File yang sudah tersimpan (unggahan berpotongan): tidak disimpan ulang. */
    let storedId: { id: string; sha256: string } | null = null;

    if (/^application\/json/i.test(req.headers.get("content-type") || "")) {
      // Jalur file besar: file sudah utuh di disk lewat /api/files/chunked; di sini hanya dibaca.
      assertSameOriginJsonRequest(req);
      const body = await readJsonBody<{ fileId?: unknown }>(req, 2 * 1024);
      const fileId = typeof body.fileId === "string" ? body.fileId.trim().slice(0, 64) : "";
      const row = fileId ? await prisma.fileUpload.findFirst({ where: { id: fileId, ownerId: auth.user.id }, select: { id: true, sha256: true, size: true, originalName: true, mime: true } }) : null;
      if (!row) throw new ApiRequestError(404, "File tidak ditemukan. Unggah ulang file.");
      if (row.size > MAX_MATERIAL_FILE_BYTES) throw new ApiRequestError(413, `Ukuran file maksimal ${MAX_MATERIAL_FILE_BYTES / 1048576} MB.`);
      const bytes = await readUpload(row.id, auth.user.id);
      if (!bytes) throw new ApiRequestError(404, "File tidak bisa dibaca. Unggah ulang file.");
      name = row.originalName;
      declaredType = row.mime;
      buffer = bytes;
      storedId = { id: row.id, sha256: row.sha256 };
    } else {
      const formData = await req.formData();
      const fileValue = formData.get("file");
      const file = fileValue instanceof File ? fileValue : null;

      if (!file) {
        return NextResponse.json({ success: false, error: "File tidak ditemukan." }, { status: 400 });
      }
      const limit = isAdmin ? MAX_ADMIN_FILE_BYTES : MAX_FILE_BYTES;
      if (file.size <= 0 || file.size > limit) {
        throw new ApiRequestError(413, `Ukuran file harus di bawah ${Math.round(limit / 1048576)} MB.`);
      }
      name = file.name;
      declaredType = file.type;
      buffer = Buffer.from(await file.arrayBuffer());
    }

    name = name.replace(/[\r\n]/g, "").slice(0, 200);
    if (!name || isSensitivePath(name)) {
      throw new ApiRequestError(400, "File rahasia atau credential tidak boleh diunggah.");
    }
    if (isBlockedFileName(name)) {
      throw new ApiRequestError(415, BLOCKED_FILE_MESSAGE);
    }
    if (TEXT_EXTENSIONS.test(name.toLowerCase()) && buffer.byteLength > MAX_TEXT_FILE_BYTES) {
      throw new ApiRequestError(413, "File teks harus di bawah 4 MB.");
    }

    // Gambar ditentukan dari magic bytes. Ekstensi gambar + isi bukan gambar → tolak.
    const looksImage = isSupportedImage(buffer);
    if (!looksImage && (IMAGE_EXTENSIONS_RE.test(name) || /^image\//i.test(declaredType))) {
      throw new ApiRequestError(
        415,
        /\.(heic|heif|svg|bmp|tiff?)$/i.test(name)
          ? "Format gambar ini belum didukung. Gunakan PNG, JPG, WebP, atau GIF."
          : `Isi "${name}" bukan gambar PNG/JPEG/WebP/GIF yang valid.`,
      );
    }
    // ZIP proyek (kode web) diberi jatah lebih besar: muat struktur + lebih banyak file inti.
    // Sisa file tetap bisa dibaca utuh oleh agen lewat fileId (tool readMaterialFile).
    const isArchive = /\.zip$/i.test(name);
    const extracted = looksImage
      ? await runWithAiOwner(auth.user.id, "context-vision", () => extractImageText(buffer, name))
      : await extractTextFromBuffer(buffer, name, isArchive ? { maxChars: 110_000, maxCharsPerZipFile: 6_000 } : {});

    if (!extracted.content.trim()) {
      return NextResponse.json(
        { success: false, error: "File berhasil dibaca, tapi tidak ada teks yang bisa diekstrak." },
        { status: 422 },
      );
    }

    const upload = storedId ?? await saveUpload({
      ownerId: auth.user.id,
      buffer,
      originalName: name,
      mime: resolveMime(name, declaredType),
    });

    const label = looksImage ? "Deskripsi & teks otomatis dari gambar" : "Ekstrak otomatis dari";
    return NextResponse.json(
      {
        success: true,
        data: {
          title: name,
          fileName: name,
          kind: extracted.kind,
          content: `[${label} ${name}]\n${extracted.content}`,
          charCount: extracted.charCount,
          fileId: upload.id,
          sha256: upload.sha256,
        },
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("API /api/context/extract failed:", error);
    return publicErrorResponse(error, "Gagal membaca file konteks.");
  }
}
