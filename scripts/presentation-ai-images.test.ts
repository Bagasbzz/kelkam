import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import type { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/db/prisma.ts";
import { createStarterDeck } from "../src/lib/presentation/model.ts";
import { declinesAiImages } from "../src/lib/presentation/ai-images.ts";
import { autoStartDeckImages } from "../src/lib/server/presentasi/art.ts";
import { chatStateBlocks } from "../src/lib/server/presentasi/chat.ts";
import { appendChatMessage, savePresentationPlan, setAiImagePreference } from "../src/lib/server/presentasi/repository.ts";
import { planInputSchema, projectPayload, readEnvelope, type PresentationEnvelope } from "../src/lib/server/presentasi/state.ts";

const suggestion = { slide: 1, prompt: "Ilustrasi pembuka kampus", role: "hero" as const };
const plan = () => ({ goal: "Sidang", audience: "Dosen", minutes: 10, density: "ringkas" as const, slides: [{ role: "pembuka", title: "Judul", point: "Isi" }], images: [suggestion] });

function store(t: { after: (fn: () => void) => void }, extra: Partial<PresentationEnvelope> = {}) {
  const box = { state: { kind: "presentation", schemaVersion: 1, revision: 2, updatedAt: "2026-12-01T00:00:00.000Z", deck: createStarterDeck("editorial"), history: [], ...extra } as PresentationEnvelope };
  const original = { transaction: prisma.$transaction, find: prisma.project.findFirst };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => strings.join("?").includes("FROM projects") ? [{ metadata: structuredClone(box.state) }] : [{ status: "running", control: null, lockToken: "klaim" }],
    project: { updateMany: async (args: { data: { metadata: PresentationEnvelope } }) => { box.state = structuredClone(args.data.metadata); return { count: 1 }; } },
  };
  prisma.$transaction = ((callback: (db: Prisma.TransactionClient) => Promise<unknown>) => callback(tx as unknown as Prisma.TransactionClient)) as typeof original.transaction;
  prisma.project.findFirst = (async () => ({ metadata: structuredClone(box.state) })) as unknown as typeof original.find;
  t.after(() => { prisma.$transaction = original.transaction; prisma.project.findFirst = original.find; });
  return box;
}

test("kalimat penolakan gambar AI dikenali tanpa salah menangkap permintaan lain", () => {
  for (const text of ["Buat 10 slide tanpa gambar AI", "jangan pakai gambar buatan AI ya", "ga usah pake ilustrasi AI", "Tidak perlu gambar AI.", "tanpa gambar, teks saja"]) assert.equal(declinesAiImages(text), true, text);
  for (const text of ["Tanpa gambar dari dokumen", "Jangan hapus gambar AI di sampul", "Pakai gambar AI", "Jangan terlalu panjang. Gambar AI boleh", "Ringkas isinya"]) assert.equal(declinesAiImages(text), false, text);
});

test("memakai hasil AI tidak membuat gambar tanpa persetujuan", async (t) => {
  for (const aiImages of [undefined, "ask", "off"] as const) {
    const box = store(t, { ...(aiImages ? { aiImages } : {}), plan: { ...plan(), images: undefined, updatedAt: "2026-12-01T00:00:00.000Z" } });
    delete box.state.plan!.images;
    const before = structuredClone(box.state);
    await autoStartDeckImages("pemilik", box.state.deck.id);
    assert.deepEqual(box.state, before, `${aiImages}: tidak ada usulan atau job baru`);
  }
});

test("pesan tanpa gambar AI disimpan per presentasi dan menghapus usulan", async (t) => {
  const box = store(t, { plan: { ...plan(), images: [suggestion, { ...suggestion, slide: 2, jobId: "lama" }], updatedAt: "2026-12-01T00:00:00.000Z" } });
  await appendChatMessage("pemilik", box.state.deck.id, { role: "user", content: "Buat ulang tanpa gambar AI" });
  assert.equal(box.state.aiImages, "off");
  assert.deepEqual(box.state.plan?.images?.map((image) => image.jobId), ["lama"], "gambar yang sudah dibuat tidak dihapus");
  await savePresentationPlan("pemilik", box.state.deck.id, "run", "klaim", plan());
  assert.equal(box.state.aiImages, "off");
  assert.ok(!box.state.plan?.images?.some((image) => !image.jobId), "usulan AI diabaikan");
  assert.equal(projectPayload(box.state).aiImages, "off");
  assert.deepEqual(readEnvelope(box.state, box.state.deck.id).aiImages, "off");
  await setAiImagePreference("pemilik", box.state.deck.id, "ask");
  await savePresentationPlan("pemilik", box.state.deck.id, "run", "klaim", plan());
  assert.equal(box.state.plan?.images?.length, 1, "usulan muncul lagi setelah pengguna mengizinkan");
  assert.equal(box.state.revision, 2, "pilihan tidak membuat versi baru");
});

test("AI hanya boleh mematikan gambar AI, tidak menyalakannya", async (t) => {
  assert.equal(planInputSchema.safeParse({ ...plan(), aiImages: "auto" }).success, false);
  const box = store(t);
  await savePresentationPlan("pemilik", box.state.deck.id, "run", "klaim", planInputSchema.parse({ ...plan(), aiImages: "off" }));
  assert.equal(box.state.aiImages, "off");
  const block = chatStateBlocks({ state: box.state, availableArt: [], proposalPending: false }, "run").find((item) => item.key === "gambar")!.text;
  assert.match(block, /Preferensi gambar AI: tanpa gambar AI/);
});

test("antarmuka tidak menjanjikan gambar otomatis", async () => {
  for (const file of ["../src/components/presentation/PresentationWorkspace.tsx", "../src/lib/client/tours.ts"]) assert.doesNotMatch(await readFile(new URL(file, import.meta.url), "utf8"), /Gambar sampul (?:dan dua slide utama )?dibuat otomatis|sedang dibuat dan dipasang otomatis/);
});
