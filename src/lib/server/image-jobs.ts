/**
 * src/lib/server/image-jobs.ts
 * -----------------------------------------------------------------------------
 * Job background untuk generate gambar AI.
 *
 * gpt-image-2 via z0ne butuh ~1.5-2.5 menit per gambar, jauh di atas batas
 * idle LiteSpeed (~120 s). Karena itu request HTTP hanya MEMBUAT job dan
 * langsung kembali; eksekusi dilakukan:
 *   1. in-process lewat `kickImageJobs()` (fire-and-forget setelah job dibuat),
 *   2. ulang dari cron tick (`tickImageJobs`) bila proses Passenger restart
 *      di tengah jalan (job `running` yang stale → diulang).
 *
 * Hasil PNG disimpan via saveUpload → FileUpload, dirujuk `fileUploadId`.
 * -----------------------------------------------------------------------------
 */

import crypto from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { generateImage } from "@/lib/ai/client";
import { saveUpload } from "@/lib/storage/upload";
import { sanitizePublicErrorText, toPublicErrorMessage } from "@/lib/errors";
import { runWithAiOwner, budgetLimit } from "@/lib/server/ai-budget";
import { maintenanceBlocks } from "@/lib/server/maintenance";

export type ImageJobStatus = "queued" | "running" | "done" | "failed";

export interface ImageJobView {
  id: string;
  status: ImageJobStatus;
  title: string;
  prompt: string;
  sessionId: string | null;
  fileId: string | null;
  /** URL untuk <img src>; hanya ada saat status done. */
  url: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

const MAX_ATTEMPTS = 2;
/** Job running tanpa update lebih lama dari ini dianggap mati (proses restart). */
export const IMAGE_STALE_MS = 6 * 60 * 1000;
const IMAGE_TIMEOUT_MS = Math.min(240_000, budgetLimit(process.env.AI_IMAGE_TIMEOUT_MS, 240_000));
/** Maks job per user yang masih antre/berjalan. */
const MAX_ACTIVE_PER_USER = 3;

const running = new Set<string>();

type Row = {
  id: string;
  status: string;
  title: string;
  prompt: string;
  sessionId: string | null;
  fileUploadId: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function toView(row: Row): ImageJobView {
  return {
    id: row.id,
    status: row.status as ImageJobStatus,
    title: row.title,
    prompt: row.prompt,
    sessionId: row.sessionId,
    fileId: row.fileUploadId,
    url: row.status === "done" && row.fileUploadId ? `/api/files/${row.fileUploadId}` : null,
    error: row.error === null ? null : toPublicErrorMessage(row.error),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getImageJob(id: string, ownerId: string): Promise<ImageJobView | null> {
  const row = await prisma.imageJob.findFirst({ where: { id, ownerId } });
  return row ? toView(row) : null;
}

export async function listImageJobs(ownerId: string, opts: { sessionId?: string; limit?: number } = {}): Promise<ImageJobView[]> {
  const rows = await prisma.imageJob.findMany({
    where: { ownerId, ...(opts.sessionId ? { sessionId: opts.sessionId } : {}) },
    orderBy: { createdAt: "desc" },
    take: Math.min(50, opts.limit ?? 20),
  });
  return rows.map(toView);
}

/**
 * Buat job baru dan langsung jalankan di background. Melempar Error bila
 * user masih punya terlalu banyak job aktif.
 */
export async function startImageJob(input: { ownerId: string; prompt: string; title?: string; sessionId?: string }): Promise<ImageJobView> {
  const row = await prisma.$transaction(async (tx) => {
  // All image admission uses the same DB lock, including the global active cap.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-image-admission'))`;
  const active = await tx.imageJob.count({ where: { ownerId: input.ownerId, status: { in: ["queued", "running"] } } });
  if (active >= MAX_ACTIVE_PER_USER) {
    throw new Error(`Masih ada ${active} gambar yang sedang diproses. Tunggu selesai dulu.`);
  }
  const globalActive = await tx.imageJob.count({ where: { status: { in: ["queued", "running"] } } });
  if (globalActive >= 12) throw new Error("Antrean gambar penuh. Coba lagi nanti.");
  return tx.imageJob.create({
    data: {
      id: `img_${crypto.randomUUID()}`,
      ownerId: input.ownerId,
      sessionId: input.sessionId ?? null,
      title: (input.title ?? "").slice(0, 160),
      prompt: input.prompt.slice(0, 4000),
      status: "queued",
    },
  });
  });
  kickImageJobs();
  return toView(row);
}

/** Jalankan job yang antre di proses ini tanpa menunggu (fire-and-forget). */
export function kickImageJobs() {
  setImmediate(() => {
    void tickImageJobs(1).catch((err) => console.error("[image-jobs] kick failed:", sanitizePublicErrorText(err instanceof Error ? err.message : String(err))));
  });
}

/**
 * Ambil maks `limit` job (queued atau running-stale) dan eksekusi sampai
 * selesai. Aman dipanggil dari cron maupun in-process.
 */
export async function tickImageJobs(limit = 1): Promise<{ processed: string[] }> {
  const staleBefore = new Date(Date.now() - IMAGE_STALE_MS);
  await prisma.imageJob.updateMany({
    where: { attempts: { gte: MAX_ATTEMPTS }, OR: [{ status: "queued" }, { status: "running", updatedAt: { lt: staleBefore } }] },
    data: { status: "failed", finishedAt: new Date(), error: "Batas percobaan gambar tercapai." },
  });
  const candidates = await prisma.imageJob.findMany({
    where: {
      OR: [
        { status: "queued" },
        { status: "running", updatedAt: { lt: staleBefore } },
      ],
      attempts: { lt: MAX_ATTEMPTS },
    },
    orderBy: { createdAt: "asc" },
    take: limit * 2,
  });

  const processed: string[] = [];
  for (const job of candidates) {
    if (processed.length >= limit) break;
    if (running.has(job.id)) continue;
    running.add(job.id);
    try {
      await runImageJob(job.id);
      processed.push(job.id);
    } finally {
      running.delete(job.id);
    }
  }
  return { processed };
}

/** Proyek Presentasi memakai UUID; sesi Laporan memakai cuid. */
const PRESENTATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sesi Laporan bisa sedang menunggu ilustrasi ini untuk DOCX lengkap. */
async function notifyReportSession(ownerId: string, sessionId: string | null) {
  if (!sessionId || PRESENTATION_ID.test(sessionId)) return;
  await import("@/lib/server/laporan/assistant")
    .then(({ announceSessionFigures }) => announceSessionFigures(sessionId, ownerId))
    .catch((error) => console.warn("[image-jobs] DOCX lengkap gagal dikirim:", error instanceof Error ? error.message.slice(0, 200) : error));
}

async function runImageJob(id: string) {
  // Mode maintenance (K8): biarkan tetap antre, dikerjakan setelah maintenance selesai.
  const pending = await prisma.imageJob.findUnique({ where: { id }, select: { ownerId: true } });
  if (!pending || await maintenanceBlocks(pending.ownerId)) return;
  // Klaim atomik: hanya satu proses yang berhasil mengubah ke running.
  const staleBefore = new Date(Date.now() - IMAGE_STALE_MS);
  const claimed = await prisma.imageJob.updateMany({
    where: { id, attempts: { lt: MAX_ATTEMPTS }, OR: [{ status: "queued" }, { status: "running", updatedAt: { lt: staleBefore } }] },
    data: { status: "running", startedAt: new Date(), error: null, attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return;

  const job = await prisma.imageJob.findUnique({ where: { id } });
  if (!job) return;

  try {
    const image = await runWithAiOwner(job.ownerId, "image-job", () => generateImage(job.prompt, { timeoutMs: IMAGE_TIMEOUT_MS }), AbortSignal.timeout(IMAGE_TIMEOUT_MS));
    const safeName = (job.title || "gambar").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "gambar";
    const upload = await saveUpload({
      ownerId: job.ownerId,
      buffer: image.png,
      originalName: `${safeName}.png`,
      mime: "image/png",
    });
    const finished = await prisma.imageJob.updateMany({
      where: { id, status: "running", attempts: job.attempts, startedAt: job.startedAt },
      data: { status: "done", fileUploadId: upload.id, finishedAt: new Date(), error: null },
    });
    if (finished.count) await notifyReportSession(job.ownerId, job.sessionId);
    // Gambar usulan Presentasi langsung dipasang ke slidenya di server (editor tidak perlu terbuka).
    if (finished.count && job.sessionId && PRESENTATION_ID.test(job.sessionId)) {
      const sessionId = job.sessionId;
      await import("@/lib/server/presentasi/repository")
        .then(({ placeFinishedPlanImage }) => placeFinishedPlanImage(job.ownerId, sessionId, id, upload.id))
        .catch((error) => console.warn(`[image-jobs] ${id} gagal dipasang otomatis:`, error instanceof Error ? error.message.slice(0, 200) : error));
    }
  } catch (err) {
    const message = toPublicErrorMessage(err, "Generate gambar gagal.");
    const exhausted = job.attempts >= MAX_ATTEMPTS;
    const failed = await prisma.imageJob.updateMany({
      where: { id, status: "running", attempts: job.attempts, startedAt: job.startedAt },
      data: { status: exhausted ? "failed" : "queued", error: message, finishedAt: exhausted ? new Date() : null },
    });
    if (exhausted && failed.count) await notifyReportSession(job.ownerId, job.sessionId);
    console.error(`[image-jobs] ${id} attempt ${job.attempts} failed:`, sanitizePublicErrorText(err instanceof Error ? err.message : "Generate gambar gagal.").slice(0, 400));
  }
}
