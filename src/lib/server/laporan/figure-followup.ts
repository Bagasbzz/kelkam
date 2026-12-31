/**
 * DOCX yang dibuat saat ilustrasi masih diproses belum memuat gambarnya.
 * Pesan chat menyimpan ID ilustrasi yang ditunggu (`toolCalls.awaitFigures`); setelah semuanya
 * selesai (atau batas waktu lewat) DOCX diekspor ulang dan dikirim sebagai pesan baru.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { listImageJobs } from "@/lib/server/image-jobs";
import type { SessionDocxResult } from "./export-docx";

/** Batas menunggu ilustrasi. Setelah lewat, DOCX dikirim dengan gambar yang sudah ada. */
export const FIGURE_WAIT_MS = 20 * 60_000;

export const docxLink = (file: { name: string; url: string; size: number }) =>
  `[Unduh ${file.name}](${file.url}) (${Math.max(1, Math.round(file.size / 1024))} KB)`;

const calls = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});

/** ID ilustrasi sesi yang masih antre atau diproses. */
export async function pendingFigureIds(ownerId: string, sessionId: string) {
  const jobs = await listImageJobs(ownerId, { sessionId, limit: 50 });
  return jobs.filter((job) => job.status === "queued" || job.status === "running").map((job) => job.id);
}

async function openRequest(db: Pick<Prisma.TransactionClient, "reportMessage">, sessionId: string) {
  const rows = await db.reportMessage.findMany({
    where: { sessionId, role: "assistant" },
    orderBy: { createdAt: "desc" },
    take: 60,
    select: { id: true, toolCalls: true, createdAt: true },
  });
  const request = rows.find((row) => Array.isArray(calls(row.toolCalls).awaitFigures));
  if (!request || rows.some((row) => calls(row.toolCalls).figuresDone === request.id)) return null;
  return { id: request.id, createdAt: request.createdAt, jobIds: (calls(request.toolCalls).awaitFigures as unknown[]).map(String) };
}

const sending = new Set<string>();

/** Kirim DOCX lengkap bila ada yang ditunggu dan ilustrasinya sudah selesai. Aman dipanggil berulang. */
export async function sendCompletedDocx(session: { id: string; ownerId: string }, exportDocx: () => Promise<SessionDocxResult>): Promise<boolean> {
  if (sending.has(session.id)) return false;
  sending.add(session.id);
  try {
    const request = await openRequest(prisma, session.id);
    if (!request) return false;
    const jobs = (await listImageJobs(session.ownerId, { sessionId: session.id, limit: 50 })).filter((job) => request.jobIds.includes(job.id));
    const waiting = jobs.filter((job) => job.status === "queued" || job.status === "running");
    if (waiting.length && Date.now() - request.createdAt.getTime() < FIGURE_WAIT_MS) return false;

    const titles = (status: "done" | "failed") => jobs.filter((job) => job.status === status).map((job) => job.title || "tanpa judul").join(", ");
    const done = jobs.filter((job) => job.status === "done").length;
    const lines: string[] = [];
    if (done) {
      try {
        const file = await exportDocx();
        lines.push(waiting.length || file.pendingFigures ? "DOCX diperbarui dengan ilustrasi yang sudah selesai." : "Ilustrasi selesai dan DOCX sudah diperbarui.", "", docxLink(file), "", `- Ilustrasi yang selesai: ${titles("done")}.`);
        if (file.missingImages) lines.push(`- Gambar yang belum ada di file: ${file.missingImageTitles.join(", ")}.`);
      } catch (error) {
        console.error("[laporan] ekspor ulang DOCX gagal:", error);
        lines.push("Ilustrasi selesai, tetapi DOCX gagal diperbarui otomatis. Gunakan tombol **DOCX** di tab Draft.");
      }
    } else {
      lines.push("DOCX tidak diperbarui karena belum ada ilustrasi yang berhasil dibuat. File sebelumnya tetap bisa dipakai.", "");
    }
    if (titles("failed")) lines.push(`- Ilustrasi yang gagal dibuat: ${titles("failed")}.`);
    if (waiting.length) lines.push(`- Belum selesai setelah ${FIGURE_WAIT_MS / 60_000} menit: ${waiting.map((job) => job.title || "tanpa judul").join(", ")}.`);

    return await prisma.$transaction(async (tx) => {
      // Proses lain (cron, tab kedua) bisa sampai di sini bersamaan; hanya satu yang mengirim pesan.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`laporan-docx:${session.id}`}))`;
      if ((await openRequest(tx, session.id))?.id !== request.id) return false;
      await tx.reportMessage.create({
        data: { sessionId: session.id, role: "assistant", content: lines.join("\n"), toolCalls: { tools: done ? ["exportDocx"] : [], figuresDone: request.id } },
      });
      return true;
    });
  } finally {
    sending.delete(session.id);
  }
}
