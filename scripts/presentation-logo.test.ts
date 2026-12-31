import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/db/prisma.ts";
import { createStarterDeck, type PresentationDeck } from "../src/lib/presentation/model.ts";
import { documentFigures, isLogoTitle, LOGO_MARKER, logoFileIds } from "../src/lib/presentation/document-figures.ts";
import { STYLE_EXAMPLES } from "../src/lib/presentation/design.ts";
import { chatStateBlocks } from "../src/lib/server/presentasi/chat.ts";
import { commitPresentationRun, detectedLogo } from "../src/lib/server/presentasi/repository.ts";
import { enforceAiDeck, type PresentationEnvelope, type RunOperation } from "../src/lib/server/presentasi/state.ts";

const material = { id: "m1", fileId: "dok", title: "Laporan", fileName: "laporan.docx", kind: "docx", images: [
  { fileId: "logo-1", title: `Gambar 1 dari laporan.docx ${LOGO_MARKER}`, logo: true },
  { fileId: "alur-1", title: "Gambar 3.1 Alur login (dari laporan.docx)" },
] };
const envelope = (deck: PresentationDeck): PresentationEnvelope => ({ kind: "presentation", schemaVersion: 1, revision: 2, updatedAt: "2026-12-01T00:00:00.000Z", deck, history: [], materials: [material] } as unknown as PresentationEnvelope);

test("logo dikenali dari penanda atau nama berkas, gambar bernomor tetap gambar isi", () => {
  for (const title of [`Gambar 1 ${LOGO_MARKER}`, "Logo UPN Veteran", "Gambar assets/logo_kampus.png dari proyek.zip", "Lambang universitas"]) assert.equal(isLogoTitle(title), true, title);
  for (const title of ["Gambar 3.4 Desain logo aplikasi", "Diagram katalog", "Gambar 2 dari Skripsi logo.docx", "Analogi sistem"]) assert.equal(isLogoTitle(title), false, title);
  const state = envelope(createStarterDeck("editorial"));
  assert.deepEqual(logoFileIds(state), ["logo-1"]);
  assert.equal(detectedLogo(state), "logo-1");
  assert.deepEqual(documentFigures(state).map((item) => item.fileId), ["alur-1"]);
});

test("AI melihat logo terpisah dari gambar yang boleh dipasang di slide", () => {
  const state = envelope(createStarterDeck("editorial"));
  const block = chatStateBlocks({ state, availableArt: [{ fileId: "logo-1", title: "Logo" }, { fileId: "ai-1", title: "Kota" }], proposalPending: false }, "run").find((item) => item.key === "gambar")!.text;
  const [available, logo] = block.split("Logo kampus (hanya untuk setPlan.design.logo");
  assert.ok(available.includes("ai-1") && !available.includes("logo-1"));
  assert.ok(logo.includes("logo-1"));
});

async function commit(t: { after: (fn: () => void) => void }, deck: PresentationDeck, output: PresentationDeck, operation: RunOperation) {
  let current = envelope(deck);
  const original = prisma.$transaction;
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => strings.join("?").includes("FROM projects")
      ? [{ metadata: structuredClone(current) }] : [{ meta: operation, status: "running", control: null, lockToken: "klaim" }],
    fileUpload: { findFirst: async () => ({ mime: "image/png", size: 1000 }) },
    imageJob: { findFirst: async () => null },
    project: { updateMany: async (args: { data: { metadata: PresentationEnvelope } }) => { current = structuredClone(args.data.metadata); return { count: 1 }; } },
    agentRun: { updateMany: async () => ({ count: 1 }) },
  };
  prisma.$transaction = ((callback: (db: Prisma.TransactionClient) => Promise<unknown>) => callback(tx as unknown as Prisma.TransactionClient)) as typeof original;
  t.after(() => { prisma.$transaction = original; });
  await commitPresentationRun("pemilik", deck.id, "run", output, "klaim");
  return current.proposal!.deck;
}
const chat: RunOperation = { operation: "chat", baseRevision: 2, message: "Perbaiki deck" };
const designed = () => { const deck = createStarterDeck("editorial"); deck.design = { ...STYLE_EXAMPLES[0].design, seed: 1 }; return deck; };

test("logo yang dipasang AI sebagai gambar sampul dipindah menjadi logo kecil", async (t) => {
  const deck = designed();
  const output = structuredClone(deck);
  output.slides[0].layout = "cover";
  output.slides[0].art = { fileId: "logo-1", role: "hero", alt: "Logo" };
  output.slides[1].art = { fileId: "alur-1", role: "cutout", alt: "Alur" };
  const result = await commit(t, deck, output, chat);
  assert.equal(result.slides[0].art, undefined);
  assert.equal(result.slides[0].layout, "cover");
  assert.equal(result.design?.logo, "logo-1");
  assert.equal(result.slides[1].art?.fileId, "alur-1", "gambar isi tetap dipakai");
});

test("AI bisa menghapus gambar sampul dan tidak meninggalkan bingkai foto kosong", async (t) => {
  const deck = designed();
  deck.slides[0] = { ...deck.slides[0], layout: "cover", art: { fileId: "logo-1", role: "hero", alt: "Logo" } };
  deck.slides[1] = { ...deck.slides[1], layout: "photo", art: { fileId: "alur-1", role: "cutout", alt: "Alur" } };
  const output = structuredClone(deck);
  delete output.slides[0].art; delete output.slides[1].art;
  const result = await commit(t, deck, output, chat);
  assert.equal(result.slides[0].art, undefined);
  assert.equal(result.slides[1].art, undefined);
  assert.notEqual(result.slides[1].layout, "photo");
});

test("revisi slide: permintaan hapus gambar berlaku walau tampilan dipertahankan", () => {
  const deck = designed();
  deck.slides[0] = { ...deck.slides[0], layout: "cover", art: { fileId: "logo-1", role: "hero", alt: "Logo" } };
  const output = structuredClone(deck);
  delete output.slides[0].art;
  const revise = (instruction: string): RunOperation => ({ operation: "revise", baseRevision: 2, slideId: deck.slides[0].id, instruction, preserve: "design" });
  assert.equal(enforceAiDeck(deck, output, revise("Tolong hapus saja gambar sampulnya")).slides[0].art, undefined);
  assert.equal(enforceAiDeck(deck, output, revise("Ringkas judulnya")).slides[0].art?.fileId, "logo-1");
});
