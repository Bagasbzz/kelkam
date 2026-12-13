/**
 * Unggahan berpotongan untuk file bahan besar (s.d. MAX_MATERIAL_FILE_BYTES).
 * -----------------------------------------------------------------------------
 * Hosting (LiteSpeed JKC) menolak body request di atas ±10–12 MB. Browser memecah file menjadi
 * potongan UPLOAD_CHUNK_BYTES; server menyambungnya ke satu file sementara di disk, lalu saat
 * selesai file dipindah ke penyimpanan biasa (saveUploadFromFile). Database hanya mencatat
 * metadata (`file_uploads`), isi file tetap di disk.
 *
 * Layout sementara: ${UPLOAD_DIR}/.chunks/${ownerId}/${uploadId}/{meta.json,data}
 *
 * Keamanan:
 *   - uploadId acak 128-bit dan selalu dicari di folder milik ownerId → tidak bisa menulis
 *     ke unggahan orang lain.
 *   - Potongan wajib berurutan (offset = ukuran yang sudah diterima). Offset lebih kecil
 *     dianggap kirim ulang potongan yang sama: file dipotong ke offset itu dulu.
 *   - Ukuran total dikunci saat mulai; byte di luar ukuran itu ditolak.
 *   - Unggahan yang ditinggal lebih dari STALE_MS dihapus otomatis.
 */
import { promises as fs, createWriteStream } from "fs";
import { randomBytes } from "crypto";
import path from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { MAX_MATERIAL_FILE_BYTES, UPLOAD_CHUNK_BYTES } from "@/lib/file-limits";
import { ApiRequestError } from "@/lib/server/request-guards";
import { BLOCKED_FILE_MESSAGE, headMatchesMime, isBlockedFileName, resolveMime } from "@/lib/security/file-types";
import { isSensitivePath } from "@/lib/security/redact-secrets";
import { saveUploadFromFile, uploadDir } from "./upload";

/** Unggahan yang tidak disentuh selama ini dianggap ditinggal. */
const STALE_MS = 6 * 60 * 60 * 1000;
/** Unggahan berjalan bersamaan per pengguna (setelah pembersihan). */
const MAX_ACTIVE_PER_OWNER = 12;
const ID_RE = /^[a-f0-9]{32}$/;

interface ChunkMeta { name: string; size: number; mime: string; createdAt: number }

/** Penulis aktif di proses ini; mencegah dua potongan ditulis bersamaan ke file yang sama. */
const writing = new Set<string>();

function ownerRoot(ownerId: string) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(ownerId)) throw new ApiRequestError(400, "Pengguna tidak valid.");
  return path.join(uploadDir(), ".chunks", ownerId);
}

function uploadPath(ownerId: string, uploadId: string) {
  if (!ID_RE.test(uploadId)) throw new ApiRequestError(404, "Unggahan tidak ditemukan.");
  return path.join(ownerRoot(ownerId), uploadId);
}

async function readMeta(dir: string): Promise<ChunkMeta> {
  try {
    const meta = JSON.parse(await fs.readFile(path.join(dir, "meta.json"), "utf8")) as ChunkMeta;
    if (typeof meta.name !== "string" || !Number.isSafeInteger(meta.size) || typeof meta.mime !== "string") throw new Error("meta");
    return meta;
  } catch {
    throw new ApiRequestError(404, "Unggahan tidak ditemukan atau sudah kedaluwarsa. Unggah ulang file.");
  }
}

async function receivedBytes(dir: string) {
  return fs.stat(path.join(dir, "data")).then((s) => s.size, () => 0);
}

/** Hapus unggahan yang ditinggal; kembalikan jumlah unggahan yang masih aktif. */
async function sweepOwner(ownerId: string, now = Date.now()) {
  const root = ownerRoot(ownerId);
  const entries = await fs.readdir(root).catch(() => [] as string[]);
  let active = 0;
  for (const name of entries) {
    const dir = path.join(root, name);
    const stat = await fs.stat(dir).catch(() => null);
    if (!stat) continue;
    if (!ID_RE.test(name) || now - stat.mtimeMs > STALE_MS) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    else active++;
  }
  return active;
}

export function cleanUploadName(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/[\r\n\\/\x00-\x1f]/g, "").trim().slice(0, 200) : "";
}

export async function startChunkedUpload(ownerId: string, input: { name?: unknown; size?: unknown; type?: unknown; allowVideo?: boolean }) {
  const name = cleanUploadName(input.name);
  if (!name) throw new ApiRequestError(400, "Nama file tidak valid.");
  if (isBlockedFileName(name)) throw new ApiRequestError(415, BLOCKED_FILE_MESSAGE);
  if (isSensitivePath(name)) throw new ApiRequestError(400, "File rahasia atau credential tidak boleh diunggah.");
  const size = Number(input.size);
  if (!Number.isSafeInteger(size) || size <= 0) throw new ApiRequestError(400, "Ukuran file tidak valid.");
  if (size > MAX_MATERIAL_FILE_BYTES) throw new ApiRequestError(413, `Ukuran file maksimal ${MAX_MATERIAL_FILE_BYTES / 1048576} MB.`);
  const mime = resolveMime(name, typeof input.type === "string" ? input.type : "");
  if (/^video\//i.test(mime) && !input.allowVideo) throw new ApiRequestError(403, "Video tidak dapat diunggah sebagai bahan.");

  if (await sweepOwner(ownerId) >= MAX_ACTIVE_PER_OWNER) {
    throw new ApiRequestError(429, "Terlalu banyak unggahan yang belum selesai. Tunggu sebentar lalu coba lagi.");
  }
  const uploadId = randomBytes(16).toString("hex");
  const dir = uploadPath(ownerId, uploadId);
  await fs.mkdir(dir, { recursive: true });
  const meta: ChunkMeta = { name, size, mime, createdAt: Date.now() };
  await fs.writeFile(path.join(dir, "meta.json"), JSON.stringify(meta), { flag: "wx" });
  return { uploadId, chunkBytes: UPLOAD_CHUNK_BYTES, size, name };
}

/**
 * Tulis satu potongan di posisi `offset`. Mengembalikan jumlah byte yang sudah diterima.
 * 409 berisi `received` bila potongan tidak berurutan, agar browser melanjutkan dari situ.
 */
export async function appendChunk(ownerId: string, uploadId: string, offset: number, body: ReadableStream<Uint8Array> | null) {
  const dir = uploadPath(ownerId, uploadId);
  const meta = await readMeta(dir);
  if (!body) throw new ApiRequestError(400, "Potongan file kosong.");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= meta.size) throw new ApiRequestError(400, "Posisi potongan tidak valid.");
  const key = `${ownerId}/${uploadId}`;
  if (writing.has(key)) throw new ApiRequestError(409, "Potongan lain sedang ditulis.");
  writing.add(key);
  const dataPath = path.join(dir, "data");
  try {
    const current = await receivedBytes(dir);
    if (offset > current) throw Object.assign(new ApiRequestError(409, "Potongan tidak berurutan."), { received: current });
    // Kirim ulang potongan yang balasannya hilang: buang bagian setelah offset lalu tulis lagi.
    if (offset < current) await fs.truncate(dataPath, offset);
    const limit = Math.min(UPLOAD_CHUNK_BYTES, meta.size - offset);
    let written = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        written += chunk.byteLength;
        if (written > limit) return cb(new ApiRequestError(413, "Potongan melebihi ukuran yang diizinkan."));
        cb(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(body as import("stream/web").ReadableStream<Uint8Array>), counter, createWriteStream(dataPath, { flags: "a" }));
    } catch (error) {
      // Jangan simpan potongan setengah jadi; browser mengirim ulang dari offset yang sama.
      await fs.truncate(dataPath, offset).catch(() => undefined);
      throw error;
    }
    if (!written) throw new ApiRequestError(400, "Potongan file kosong.");
    // Potongan selain yang terakhir harus penuh agar offset browser dan server selalu sama.
    if (written !== limit) {
      await fs.truncate(dataPath, offset).catch(() => undefined);
      throw Object.assign(new ApiRequestError(409, "Potongan tidak lengkap, kirim ulang."), { received: offset });
    }
    await fs.utimes(dir, new Date(), new Date()).catch(() => undefined);
    return { received: offset + written, size: meta.size };
  } finally {
    writing.delete(key);
  }
}

/** Satukan unggahan menjadi FileUpload biasa. */
export async function finishChunkedUpload(ownerId: string, uploadId: string) {
  const dir = uploadPath(ownerId, uploadId);
  const meta = await readMeta(dir);
  const key = `${ownerId}/${uploadId}`;
  if (writing.has(key)) throw new ApiRequestError(409, "Potongan terakhir masih ditulis.");
  const received = await receivedBytes(dir);
  if (received !== meta.size) {
    throw Object.assign(new ApiRequestError(409, `Unggahan belum lengkap (${received} dari ${meta.size} byte).`), { received });
  }
  const dataPath = path.join(dir, "data");
  const handle = await fs.open(dataPath, "r");
  const head = Buffer.alloc(16);
  try { await handle.read(head, 0, 16, 0); } finally { await handle.close(); }
  if (!headMatchesMime(meta.mime, head.subarray(0, Math.min(16, meta.size)))) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw new ApiRequestError(415, `Isi file "${meta.name}" tidak sesuai dengan tipenya.`);
  }
  try {
    const saved = await saveUploadFromFile({ ownerId, tmpPath: dataPath, originalName: meta.name, mime: meta.mime });
    return { ...saved, name: meta.name, mime: meta.mime };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function cancelChunkedUpload(ownerId: string, uploadId: string) {
  await fs.rm(uploadPath(ownerId, uploadId), { recursive: true, force: true }).catch(() => undefined);
}
