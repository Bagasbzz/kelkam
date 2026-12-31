import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { KIT_TEMPLATES } from "../src/lib/presentation/kits.ts";
import { sceneFor } from "../src/lib/presentation/design.ts";
import { SAMPLE_SLIDES } from "../src/lib/presentation/sample-deck.ts";
import { checkSlideVisual, repairVisuals, settleVisuals, visualFixMessage } from "../src/lib/presentation/visual-check.ts";
import { createStarterDeck, type PresentationDeck, type PresentationSlide } from "../src/lib/presentation/model.ts";
import type { PresentationEnvelope } from "../src/lib/server/presentasi/state.ts";

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const deckOf = (slides: readonly PresentationSlide[], template = KIT_TEMPLATES[0]): PresentationDeck => ({ id: randomUUID(), title: "Uji", theme: "editorial", design: { ...template.design, seed: 7, institution: "Universitas Contoh" }, slides: [...slides] });
const bullets: PresentationSlide = { ...SAMPLE_SLIDES[3], id: randomUUID() };
const codes = (deck: PresentationDeck, index = 0) => checkSlideVisual(deck, index).map((issue) => issue.code);

test("semua komposisi di semua template lolos pemeriksaan visual", () => {
  const withArt = SAMPLE_SLIDES.map((slide) => ["photo", "figure"].includes(slide.layout) ? { ...slide, art: { fileId: "gambar", role: "hero" as const, alt: "", ratio: 1.3 } } : slide);
  for (const template of KIT_TEMPLATES) {
    const deck = deckOf(withArt, template);
    deck.slides.forEach((slide, i) => assert.deepEqual(checkSlideVisual(deck, i), [], `${template.id}/${slide.layout}`));
  }
  const plain = { ...deckOf(SAMPLE_SLIDES), design: undefined };
  plain.slides.forEach((slide, i) => assert.deepEqual(checkSlideVisual(plain, i), [], `tanpa desain/${slide.layout}`));
});

test("teks keluar kotak, teks bertabrakan, dan teks menimpa gambar dikenali", () => {
  const narrow = { ...bullets, body: ["Kalimat yang cukup panjang untuk tidak pernah muat di kotak sekecil ini walaupun hurufnya dikecilkan."], adjustments: [{ target: "body-0" as const, x: 4, y: 4, w: 1, h: 0.3 }] };
  assert.ok(codes(deckOf([narrow])).includes("text-overflow"));
  const scene = sceneFor(deckOf([bullets]), 0), second = scene.elements.find((element) => element.editKey === "body-1")!;
  const stacked = { ...bullets, adjustments: [{ target: "body-0" as const, x: second.x, y: second.y, w: second.w, h: Math.max(0.4, second.h) }] };
  const hit = checkSlideVisual(deckOf([stacked]), 0).find((issue) => issue.code === "collision");
  assert.deepEqual(hit?.targets, ["body-0", "body-1"]);
  const photo = { ...SAMPLE_SLIDES[4], art: { fileId: "gambar", role: "hero" as const, alt: "", ratio: 1.3 } };
  const art = sceneFor(deckOf([photo]), 0).elements.find((element) => element.editKey === "art")!;
  const covering = { ...photo, adjustments: [{ target: "body-0" as const, x: art.x, y: art.y + 0.5, w: Math.min(4, art.w), h: 0.8 }] };
  assert.ok(checkSlideVisual(deckOf([covering]), 0).some((issue) => issue.targets.includes("art")));
});

test("hanya slide bermasalah yang diperbaiki; slide lain, slide terkunci, dan isi teks tidak berubah", () => {
  const scene = sceneFor(deckOf([bullets]), 0), second = scene.elements.find((element) => element.editKey === "body-1")!;
  const bad = { ...bullets, adjustments: [{ target: "body-0" as const, x: second.x, y: second.y, w: second.w, h: Math.max(0.4, second.h) }] };
  const good = { ...SAMPLE_SLIDES[5], id: randomUUID() }, locked = { ...bad, id: randomUUID(), locked: true }, old = { ...bad, id: randomUUID() };
  const deck = deckOf([good, bad, locked, old]);
  const result = repairVisuals(deck, (slide) => slide.id === old.id);
  assert.deepEqual(result.repaired, [bad.id]);
  assert.deepEqual(result.remaining, []);
  assert.equal(result.slides[0], good);
  assert.equal(result.slides[2], locked);
  assert.equal(result.slides[3], old);
  assert.deepEqual(result.slides[1].body, bad.body);
  assert.deepEqual(checkSlideVisual({ ...deck, slides: result.slides }, 1), []);
  const refused = repairVisuals(deck, (slide) => slide.id === old.id, false);
  assert.ok(refused.remaining.length && refused.remaining.every((issue) => issue.slideId === bad.id));
  const message = visualFixMessage(deck.slides, refused.remaining);
  assert.ok(message.includes(bad.id) && !message.includes(good.id));
  assert.match(message, /Slide 2/);
  assert.equal(settleVisuals(deck, 20, () => true).slides.length, 4);
});

test("revisi AI yang merusak tampilan ditolak dengan id slide, lalu diserahkan dengan catatan setelah dua kali", async (t) => {
  const { prisma } = await import("../src/lib/db/prisma.ts");
  const { commitPresentationRun, parseRunOperation } = await import("../src/lib/server/presentasi/repository.ts");
  const deck = createStarterDeck("editorial");
  const slide: PresentationSlide = { ...bullets, title: "Masalah", body: ["Antrean."], adjustments: [{ target: "body-0", x: 4, y: 4, w: 1.6, h: 0.4 }] };
  deck.design = { ...KIT_TEMPLATES[0].design, seed: 7 };
  deck.slides = [{ ...SAMPLE_SLIDES[0], id: randomUUID() }, slide];
  let current = { kind: "presentation", schemaVersion: 1, revision: 1, updatedAt: "2026-12-31T00:00:00.000Z", deck, history: [] } as unknown as PresentationEnvelope;
  let meta: Record<string, unknown> = { operation: "revise", slideId: slide.id, instruction: "Perjelas isinya", preserve: "design", baseRevision: 1 };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => strings.join("?").includes("FROM projects") ? [{ metadata: clone(current) }] : [{ meta: clone(meta), status: "running", control: null, lockToken: "claim" }],
    project: { updateMany: async (args: { data: { metadata: PresentationEnvelope } }) => { current = clone(args.data.metadata); return { count: 1 }; } },
    agentRun: { updateMany: async (args: { data: { meta: Record<string, unknown> } }) => { meta = clone(args.data.meta); return { count: 1 }; } },
  };
  const saved = prisma.$transaction;
  prisma.$transaction = ((callback: (client: unknown) => Promise<unknown>) => callback(tx)) as typeof prisma.$transaction;
  t.after(() => { prisma.$transaction = saved; });
  const commit = (body: string) => commitPresentationRun("owner", deck.id, "run", { ...slide, body: [body] }, "claim") as Promise<{ success: boolean; error?: string; catatanVisual?: string }>;
  const long = "Antrean panjang terjadi setiap jam sibuk karena petugas mencatat semua peminjaman satu per satu di buku tulis tanpa bantuan sistem.";
  for (const round of [1, 2]) {
    const rejected = await commit(long);
    assert.equal(rejected.success, false);
    assert.ok(rejected.error?.includes(slide.id));
    assert.equal(meta.visualRounds, round);
    assert.equal(parseRunOperation(meta).operation, "revise", "meta run tetap terbaca setelah penolakan");
    assert.equal(current.proposal, undefined);
  }
  const handed = await commit(long);
  assert.equal(handed.success, true);
  assert.match(handed.catatanVisual ?? "", /slide 2: Teks isi ke-1 tidak muat/);

  current = { ...current, proposal: undefined }; delete meta.proposedRevision; delete meta.visualRounds;
  const fine = await commit("Antre lama.");
  assert.equal(fine.success, true);
  assert.equal(fine.catatanVisual, undefined);
});
