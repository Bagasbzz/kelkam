import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { prisma } from "../src/lib/db/prisma.ts";
import { awaitedFigures } from "../src/lib/client/pending-docx.ts";
import { FIGURE_WAIT_MS, pendingFigureIds, sendCompletedDocx } from "../src/lib/server/laporan/figure-followup.ts";

type Message = { id: string; role: string; content: string; toolCalls: Record<string, unknown>; createdAt: Date };
const session = { id: "sesi-1", ownerId: "pemilik" };

function store(t: { after: (fn: () => void) => void }, statuses: string[], askedAt = new Date()) {
  const jobs = statuses.map((status, i) => ({ id: `img-${i + 1}`, ownerId: "pemilik", sessionId: "sesi-1", title: `Ilustrasi ${i + 1}`, prompt: "p", status, fileUploadId: status === "done" ? `file-${i + 1}` : null, error: null, createdAt: askedAt, updatedAt: askedAt }));
  const messages: Message[] = [{ id: "m1", role: "assistant", content: "Ilustrasi masih dibuat", toolCalls: { awaitFigures: jobs.map((job) => job.id) }, createdAt: askedAt }];
  const reportMessage = {
    findMany: async () => [...messages].reverse(),
    create: async ({ data }: { data: Omit<Message, "id" | "createdAt"> }) => { messages.push({ ...data, id: `m${messages.length + 1}`, createdAt: new Date() }); },
  };
  const original = { reportMessage: prisma.reportMessage, imageJob: prisma.imageJob, transaction: prisma.$transaction };
  let lock: Promise<unknown> = Promise.resolve();
  Object.assign(prisma, {
    reportMessage, imageJob: { findMany: async () => jobs },
    $transaction: (work: (tx: unknown) => Promise<unknown>) => (lock = lock.then(() => work({ $executeRaw: async () => 0, reportMessage }))),
  });
  t.after(() => { Object.assign(prisma, { reportMessage: original.reportMessage, imageJob: original.imageJob, $transaction: original.transaction }); });
  let exports = 0;
  const exportDocx = async () => { exports++; return { fileId: "f", name: "Laporan.docx", url: "/api/files/f", size: 20480, pendingFigures: 0, missingImages: 0, missingImageTitles: [], pendingFigureTitles: [] } as never; };
  return { jobs, messages, exportDocx, count: () => exports };
}

test("DOCX tidak diekspor ulang selama ilustrasi masih dibuat, lalu dikirim sekali setelah selesai", async (t) => {
  const box = store(t, ["done", "running"]);
  assert.deepEqual(await pendingFigureIds("pemilik", "sesi-1"), ["img-2"]);
  assert.equal(await sendCompletedDocx(session, box.exportDocx), false);
  assert.equal(box.count(), 0);
  assert.equal(box.messages.length, 1);
  box.jobs[1].status = "done";
  assert.equal(await sendCompletedDocx(session, box.exportDocx), true);
  assert.equal(await sendCompletedDocx(session, box.exportDocx), false, "tidak dikirim dua kali");
  assert.equal(box.count(), 1);
  assert.equal(box.messages.length, 2);
  assert.match(box.messages[1].content, /Ilustrasi selesai dan DOCX sudah diperbarui[\s\S]*\[Unduh Laporan\.docx\]\(\/api\/files\/f\) \(20 KB\)/);
});

test("ilustrasi gagal disebutkan apa adanya", async (t) => {
  const some = store(t, ["done", "failed"]);
  await sendCompletedDocx(session, some.exportDocx);
  assert.match(some.messages[1].content, /gagal dibuat: Ilustrasi 2/);
});

test("semua ilustrasi gagal: tidak ada file baru yang diklaim", async (t) => {
  const box = store(t, ["failed"]);
  await sendCompletedDocx(session, box.exportDocx);
  assert.equal(box.count(), 0);
  assert.match(box.messages[1].content, /tidak diperbarui/);
  assert.doesNotMatch(box.messages[1].content, /Unduh/);
});

test("lewat batas waktu: DOCX dikirim dengan ilustrasi yang ada dan sisanya disebutkan", async (t) => {
  const box = store(t, ["done", "running"], new Date(Date.now() - FIGURE_WAIT_MS - 1000));
  assert.equal(await sendCompletedDocx(session, box.exportDocx), true);
  assert.equal(box.count(), 1);
  assert.match(box.messages[1].content, /Belum selesai setelah 20 menit: Ilustrasi 2/);
});

test("ekspor ulang gagal: pengguna diarahkan ke tombol DOCX", async (t) => {
  const box = store(t, ["done"]);
  t.mock.method(console, "error", () => {});
  await sendCompletedDocx(session, async () => { throw new Error("rusak"); });
  assert.match(box.messages[1].content, /gagal diperbarui otomatis/);
});

test("kemajuan di chat hanya tampil selama DOCX lengkap belum terkirim", () => {
  const ask = { id: "m1", toolCalls: { awaitFigures: ["a", "b"] } };
  const figures = [{ id: "a", status: "done" as const }, { id: "b", status: "running" as const }];
  assert.deepEqual(awaitedFigures([ask], figures), { finished: 1, total: 2 });
  assert.equal(awaitedFigures([ask, { id: "m2", toolCalls: { figuresDone: "m1" } }], figures), null);
  assert.equal(awaitedFigures([{ id: "lama", toolCalls: null }], figures), null, "riwayat lama tetap aman");
});

test("ilustrasi yang selesai atau gagal memicu pengiriman, dan semua jalur ekspor mencatat yang ditunggu", async () => {
  const read = (file: string) => readFile(new URL(file, import.meta.url), "utf8");
  const jobs = await read("../src/lib/server/image-jobs.ts");
  assert.equal(jobs.match(/await notifyReportSession\(job\.ownerId, job\.sessionId\)/g)?.length, 2);
  const assistant = await read("../src/lib/server/laporan/assistant.ts");
  assert.ok(assistant.includes("awaitFigures: ids") && assistant.includes("...(awaitFigures.length ? { awaitFigures } : {})"));
});
