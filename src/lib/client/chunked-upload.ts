/**
 * Unggah file bahan besar (s.d. MAX_MATERIAL_FILE_BYTES) dengan memecahnya menjadi potongan kecil,
 * lalu minta server membacanya. Pengguna cukup memilih file seperti biasa; pemecahan, kirim ulang
 * potongan yang gagal, dan penyatuan berjalan otomatis.
 */
import { UPLOAD_CHUNK_BYTES } from "../file-limits";

export interface UploadedFile { fileId: string; sha256: string; size: number; mime: string; name: string }
export interface ExtractedMaterial { title: string; fileName: string; kind: string; content: string; charCount?: number; fileId: string }
export interface UploadOptions { signal?: AbortSignal; onProgress?: (fraction: number) => void }

const RETRIES = 4;

class UploadHttpError extends Error {
  constructor(public status: number, message: string, public received?: number) { super(message); }
}

async function readJson(res: Response) {
  return (await res.json().catch(() => null)) as { success?: boolean; error?: string; received?: number; data?: Record<string, unknown> } | null;
}

function httpError(res: Response, json: Awaited<ReturnType<typeof readJson>>, fallback: string) {
  const message = json?.error || (res.status === 413 ? "Potongan file ditolak server karena terlalu besar." : res.status === 429 ? "Terlalu banyak unggahan. Tunggu sebentar lalu coba lagi." : fallback);
  return new UploadHttpError(res.status, message, typeof json?.received === "number" ? json.received : undefined);
}

const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason ?? new DOMException("Aborted", "AbortError")); }, { once: true });
});

/** Gangguan sementara (jaringan, server sibuk) diulang; kesalahan isi/izin langsung dihentikan. */
const retryable = (error: unknown) => !(error instanceof UploadHttpError) || error.status >= 500 || error.status === 408 || error.status === 409 || error.status === 429;

export async function uploadFileInChunks(file: File, options: UploadOptions = {}): Promise<UploadedFile> {
  const { signal, onProgress } = options;
  const json = { "Content-Type": "application/json" };
  const startRes = await fetch("/api/files/chunked", {
    method: "POST", credentials: "same-origin", headers: json, signal,
    body: JSON.stringify({ name: file.name, size: file.size, type: file.type }),
  });
  const started = await readJson(startRes);
  if (!startRes.ok || !started?.success || !started.data) throw httpError(startRes, started, `Gagal mulai mengunggah ${file.name}.`);
  const uploadId = String(started.data.uploadId);
  const chunkBytes = Math.min(Number(started.data.chunkBytes) || UPLOAD_CHUNK_BYTES, UPLOAD_CHUNK_BYTES);
  const root = `/api/files/chunked/${encodeURIComponent(uploadId)}`;

  try {
    let offset = 0;
    let failures = 0;
    onProgress?.(0);
    while (offset < file.size) {
      const end = Math.min(offset + chunkBytes, file.size);
      try {
        const res = await fetch(`${root}?offset=${offset}`, {
          method: "PUT", credentials: "same-origin", signal,
          headers: { "Content-Type": "application/octet-stream" },
          body: file.slice(offset, end),
        });
        const body = await readJson(res);
        if (!res.ok || !body?.success) throw httpError(res, body, `Gagal mengunggah ${file.name}.`);
        offset = Number(body.data?.received) || end;
        failures = 0;
        onProgress?.(offset / file.size);
      } catch (error) {
        if (signal?.aborted) throw error;
        // Server memberi tahu posisi yang benar (mis. balasan potongan sebelumnya hilang): lanjut dari sana.
        if (error instanceof UploadHttpError && error.status === 409 && error.received !== undefined && error.received !== offset) {
          offset = error.received;
          continue;
        }
        if (!retryable(error) || ++failures > RETRIES) {
          throw error instanceof UploadHttpError ? error : new Error(`Koneksi terputus saat mengunggah ${file.name}. Coba lagi.`);
        }
        await wait(1000 * 2 ** (failures - 1), signal);
      }
    }
    // Penyatuan juga diulang bila koneksi putus; server aman dipanggil ulang selama unggahan masih ada.
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(root, { method: "POST", credentials: "same-origin", headers: json, signal, body: "{}" });
        const body = await readJson(res);
        if (!res.ok || !body?.success || !body.data) throw httpError(res, body, `Gagal menyatukan ${file.name}.`);
        onProgress?.(1);
        return body.data as unknown as UploadedFile;
      } catch (error) {
        if (signal?.aborted || !retryable(error) || attempt >= RETRIES) throw error;
        await wait(1000 * 2 ** attempt, signal);
      }
    }
  } catch (error) {
    void fetch(root, { method: "DELETE", credentials: "same-origin" }).catch(() => undefined);
    throw error;
  }
}

/** Unggah berpotongan lalu minta server membaca isinya (teks, ZIP, gambar) sebagai bahan AI. */
export async function uploadAndExtractMaterial(file: File, options: UploadOptions = {}): Promise<ExtractedMaterial> {
  // Unggahan dihitung 90% progres; sisanya saat server membaca file.
  const uploaded = await uploadFileInChunks(file, { ...options, onProgress: (f) => options.onProgress?.(f * 0.9) });
  const res = await fetch("/api/context/extract", {
    method: "POST", credentials: "same-origin", signal: options.signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileId: uploaded.fileId }),
  });
  const body = (await res.json().catch(() => null)) as { success?: boolean; error?: string; data?: ExtractedMaterial } | null;
  if (!res.ok || !body?.success || !body.data?.fileId) throw new Error(body?.error || `Gagal membaca ${file.name}.`);
  options.onProgress?.(1);
  return body.data;
}
