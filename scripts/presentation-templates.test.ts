import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import JSZip from "jszip";
import { deckSchema, type PresentationDeck, type PresentationSlide } from "../src/lib/presentation/model.ts";
import { sceneFor } from "../src/lib/presentation/design.ts";
import { KIT_TEMPLATES } from "../src/lib/presentation/kits.ts";
import { applyTemplate, currentTemplate, SAMPLE_SLIDES, templatePreviewDeck } from "../src/lib/presentation/sample-deck.ts";
import { documentFigures, figureCaption, figureDisplayCaption, figureSlideTitle, LOGO_MARKER } from "../src/lib/presentation/document-figures.ts";
import { keepFiguresWhole, placeApprovedFigures } from "../src/lib/server/presentasi/figures.ts";
import { docxCaptions } from "../src/lib/server/presentasi/material-images.ts";
import { chatStateBlocks } from "../src/lib/server/presentasi/chat.ts";
import { MAX_CHAT_SLIDES, type PresentationEnvelope } from "../src/lib/server/presentasi/state.ts";

const slide = (layout: PresentationSlide["layout"], title: string, body: string[] = [], extra: Partial<PresentationSlide> = {}): PresentationSlide =>
  ({ id: randomUUID(), layout, title, eyebrow: "", body, notes: "", source: "", locked: false, ...extra });

test("galeri: setiap template merender 12 halaman contoh tanpa error, semua komposisi terwakili", () => {
  assert.equal(SAMPLE_SLIDES.length, 12);
  assert.equal(deckSchema.safeParse(templatePreviewDeck(KIT_TEMPLATES[0])).success, true);
  const layouts = new Set(SAMPLE_SLIDES.map((item) => item.layout));
  for (const layout of ["cover", "agenda", "section", "bullets", "photo", "cards", "process", "stats", "compare", "figure", "quote", "closing"]) assert.ok(layouts.has(layout as PresentationSlide["layout"]), layout);
  for (const template of KIT_TEMPLATES) {
    const deck = templatePreviewDeck(template);
    assert.equal(deck.design?.kit, template.kit);
    deck.slides.forEach((item, i) => {
      const scene = sceneFor(deck, i);
      assert.ok(scene.elements.some((element) => element.type === "text" && element.editKey === "title"), `${template.id} halaman ${i + 1} punya judul`);
    });
  }
});

test("galeri: pratinjau dan ganti template memakai slide pengguna, isi tetap, identitas deck tetap", () => {
  const deck: PresentationDeck = {
    id: randomUUID(), title: "Deck saya", theme: "editorial",
    design: { ...KIT_TEMPLATES[0].design, seed: 1234, logo: "logo-file", institution: "Universitas Contoh" },
    slides: [slide("cover", "Judul saya", ["Sub"]), slide("bullets", "Poin", ["A", "B"], { locked: true })],
  };
  const target = KIT_TEMPLATES.find((item) => item.kit === "korporat")!;
  const preview = templatePreviewDeck(target, deck);
  assert.deepEqual(preview.slides, deck.slides, "pratinjau 'Slide Anda' memakai slide pengguna");
  const changed = applyTemplate(deck, target);
  assert.equal(changed.design?.kit, "korporat");
  assert.equal(changed.design?.seed, 1234);
  assert.equal(changed.design?.logo, "logo-file");
  assert.equal(changed.design?.institution, "Universitas Contoh");
  assert.deepEqual(changed.slides, deck.slides, "isi, urutan, dan kunci slide tidak berubah");
  assert.equal(deckSchema.safeParse(changed).success, true);
  assert.equal(currentTemplate(changed)?.id, target.id);
  assert.equal(currentTemplate({ design: undefined }), undefined, "deck lama tanpa template");
  // Deck lama (renderer lama) bisa dipindah ke template: layout lama dipetakan oleh renderer kit.
  const legacy = applyTemplate({ ...deck, design: undefined, slides: [slide("title", "Lama", ["x"]), slide("timeline", "Alur", ["a", "b", "c"])] }, target);
  legacy.slides.forEach((_, i) => assert.ok(sceneFor(legacy, i).elements.length > 0));
});

test("figure: tanpa penjelasan di samping, gambar memakai lebar penuh dan tidak dipotong", () => {
  const design = { ...KIT_TEMPLATES[5].design, seed: 9 };
  const art = { fileId: "diagram-1", role: "cutout" as const, alt: "Activity diagram" };
  const deckOf = (body: string[]): PresentationDeck => ({ id: randomUUID(), title: "x", theme: "editorial", design, slides: [slide("figure", "Activity diagram login", body, { art })] });
  const imageOf = (deck: PresentationDeck) => sceneFor(deck, 0).elements.find((element) => element.type === "image" && element.editKey === "art");
  const wide = imageOf(deckOf(["Gambar 3.2 Activity diagram login"]));
  const side = imageOf(deckOf(["Gambar 3.2 Activity diagram login", "Penjelasan: alur masuk pengguna."]));
  assert.ok(wide && side && wide.type === "image" && side.type === "image");
  assert.equal(wide.crop, "contain");
  assert.ok(wide.w > side.w + 1.5, `lebar penuh ${wide.w} > ${side.w}`);
});

test("gambar dokumen: logo dikecualikan, keterangan dan judul slide terbaca", () => {
  const figures = documentFigures({
    source: { figures: [{ fileId: "logo", title: `Gambar 1 dari laporan.docx ${LOGO_MARKER}` }, { fileId: "d1", title: "Diagram: Activity Diagram Peminjaman" }] },
    materials: [
      { fileId: "m1", title: "skripsi", fileName: "skripsi.docx", images: [{ fileId: "logo2", title: "x", logo: true }, { fileId: "i1", title: "Gambar 3.2 Flowchart login (dari skripsi.docx)" }] },
      { fileId: "png1", title: "Tangkapan layar beranda", fileName: "beranda.png" },
    ],
  });
  assert.deepEqual(figures.map((item) => item.fileId), ["d1", "i1", "png1"]);
  assert.equal(figureCaption("Gambar 3.2 Flowchart login (dari skripsi.docx)"), "Gambar 3.2 Flowchart login");
  assert.equal(figureSlideTitle("Gambar 3.2 Flowchart login (dari skripsi.docx)"), "Flowchart login");
  assert.equal(figureSlideTitle("Diagram: Activity Diagram Peminjaman"), "Activity Diagram Peminjaman");
  assert.equal(figureSlideTitle("Gambar 4 dari laporan.docx"), "Gambar dari dokumen");
  assert.equal(figureSlideTitle("Gambar hal. 12 dari laporan.pdf"), "Gambar dari dokumen");
  assert.equal(figureSlideTitle("Gambar docs/activity_login.png dari app.zip"), "Activity login");
  assert.equal(figureDisplayCaption("Gambar docs/activity_login.png dari app.zip"), "Activity login");
});

test("gambar disetujui pasti masuk deck: disisipkan sebelum penutup, utuh, tidak dobel, patuh batas slide", () => {
  const figures = [{ fileId: "d1", title: "Gambar 3.1 Use case diagram (dari skripsi.docx)" }, { fileId: "d2", title: "Gambar 3.2 Activity diagram login (dari skripsi.docx)" }];
  const slides = [slide("cover", "Sampul"), slide("figure", "Use case", ["Gambar 3.1 Use case diagram"], { art: { fileId: "d1", role: "cutout", alt: "x" } }), slide("closing", "Terima kasih")];
  const placed = placeApprovedFigures(slides, ["d1", "d2", "tidak-ada"], figures, () => "00000000-0000-4000-8000-000000000042");
  assert.deepEqual(placed.slides.map((item) => item.title), ["Sampul", "Use case", "Activity diagram login", "Terima kasih"]);
  const added = placed.slides[2];
  assert.equal(added.layout, "figure");
  assert.deepEqual(added.art, { fileId: "d2", role: "cutout", alt: "Gambar 3.2 Activity diagram login" });
  assert.deepEqual(added.body, ["Gambar 3.2 Activity diagram login"]);
  assert.equal(deckSchema.shape.slides.element.safeParse(added).success, true);
  assert.deepEqual(placed.added, ["Gambar 3.2 Activity diagram login"]);
  // Gambar di komposisi yang tidak menampilkannya (mis. agenda) tidak dihitung terpasang.
  const hidden = placeApprovedFigures([slide("agenda", "Agenda", ["a"], { art: { fileId: "d1", role: "hero", alt: "x" } })], ["d1"], figures, randomUUID);
  assert.equal(hidden.slides.length, 2);
  const full = Array.from({ length: MAX_CHAT_SLIDES }, (_, i) => slide("bullets", `S${i}`, ["a"]));
  const limited = placeApprovedFigures(full, ["d2"], figures, randomUUID);
  assert.equal(limited.slides.length, MAX_CHAT_SLIDES);
  assert.deepEqual(limited.skipped, ["Gambar 3.2 Activity diagram login"]);
  // Batas 12 aset gambar per deck (satu untuk logo): gambar baru tidak ditambah bila sudah 11 aset.
  const busy = Array.from({ length: 11 }, (_, i) => slide("photo", `F${i}`, [], { art: { fileId: `ai-${i}`, role: "hero", alt: "x" } }));
  assert.deepEqual(placeApprovedFigures(busy, ["d2"], figures, randomUUID).skipped, ["Gambar 3.2 Activity diagram login"]);
  const whole = keepFiguresWhole([slide("photo", "Foto", [], { art: { fileId: "d1", role: "hero", alt: "x" } }), slide("photo", "AI", [], { art: { fileId: "ai-1", role: "hero", alt: "x" } }), slide("photo", "Kunci", [], { art: { fileId: "d1", role: "background", alt: "x" }, locked: true })], new Set(["d1"]));
  assert.deepEqual(whole.map((item) => item.art?.role), ["cutout", "hero", "background"], "hanya gambar dokumen pada slide tidak terkunci");
});

test("keterangan gambar DOCX terbaca per file media (di bawah, di paragraf yang sama, atau di atas)", async () => {
  const zip = new JSZip();
  const p = (inner: string) => `<w:p><w:pPr/>${inner}</w:p>`;
  const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const pic = (id: string) => `<w:r><w:drawing><a:blip r:embed="${id}"/></w:drawing></w:r>`;
  zip.file("word/document.xml", `<w:document><w:body>${[
    p(run("BAB III")), p(pic("rId5")), p(run("Gambar 3.1 Use Case Diagram &amp; aktor")),
    p(run("Tabel 3.2 Struktur tabel buku")), p(pic("rId6")),
    p(pic("rId7")), p(run("Paragraf biasa tanpa keterangan.")),
  ].join("")}</w:body></w:document>`);
  zip.file("word/_rels/document.xml.rels", `<Relationships><Relationship Id="rId5" Type="image" Target="media/image1.png"/><Relationship Id="rId6" Type="image" Target="media/image2.png"/><Relationship Id="rId7" Type="image" Target="media/image3.png"/></Relationships>`);
  const captions = await docxCaptions(await zip.generateAsync({ type: "nodebuffer" }));
  assert.equal(captions.get("word/media/image1.png"), "Gambar 3.1 Use Case Diagram & aktor");
  assert.equal(captions.get("word/media/image2.png"), "Tabel 3.2 Struktur tabel buku");
  assert.equal(captions.has("word/media/image3.png"), false);
});

test("status chat memisahkan gambar dokumen dan menandai bila belum ditanyakan", () => {
  const deck: PresentationDeck = { id: randomUUID(), title: "x", theme: "editorial", slides: [slide("cover", "x")] };
  const state: PresentationEnvelope = {
    kind: "presentation", schemaVersion: 1, revision: 1, updatedAt: "2026-11-30T00:00:00.000Z", deck, history: [],
    materials: [{ id: "m1", fileId: "f1", title: "skripsi", fileName: "skripsi.docx", kind: "document", images: [{ fileId: "d1", title: "Gambar 3.2 Activity diagram login (dari skripsi.docx)" }, { fileId: "logo", title: `Gambar 1 ${LOGO_MARKER}`, logo: true }] }],
  };
  const text = (current: PresentationEnvelope) => chatStateBlocks({ state: current, availableArt: [{ fileId: "d1", title: "a" }, { fileId: "logo", title: "Logo" }], proposalPending: false }, "run-1").find((block) => block.key === "gambar")!.text;
  const asked = text(state);
  assert.match(asked, /Gambar dari dokumen/);
  assert.match(asked, /Activity diagram login/);
  assert.match(asked, /BELUM DITANYAKAN/);
  assert.match(asked, /Gambar tersedia/);
  const plan = { goal: "g", audience: "a", minutes: 10, density: "ringkas" as const, slides: [{ role: "r", title: "t", point: "p" }], updatedAt: "2026-11-30T00:00:00.000Z" };
  assert.match(text({ ...state, plan: { ...plan, figures: ["d1"] } }), /Disetujui pengguna \(setPlan\.figures\): d1/);
  assert.match(text({ ...state, plan: { ...plan, figures: [] } }), /pengguna menolak/);
});

test("setPlan menolak rencana sebelum gambar dokumen ditanyakan; finishDeck menambah gambar disetujui; template pengguna tidak dikembalikan", async (t) => {
  const { prisma } = await import("../src/lib/db/prisma.ts");
  const { blankDeck, finishDraftDeck, savePresentationPlan } = await import("../src/lib/server/presentasi/repository.ts");
  const blank = blankDeck("Sidang skripsi");
  assert.equal(deckSchema.safeParse(blank).success, true);
  assert.equal(blank.slides.length, 1);
  assert.equal(blank.slides[0].layout, "cover");
  assert.ok(blank.design?.kit, "proyek baru langsung memakai template baru, bukan renderer lama");

  const korporat = KIT_TEMPLATES.find((item) => item.kit === "korporat")!;
  const userDeck: PresentationDeck = { ...blank, design: { ...korporat.design, seed: 55 }, slides: [slide("cover", "Sidang"), slide("closing", "Terima kasih")] };
  let current: PresentationEnvelope = {
    kind: "presentation", schemaVersion: 1, revision: 3, updatedAt: "2026-11-30T00:00:00.000Z", deck: userDeck,
    history: [{ revision: 2, deck: blank, createdAt: "2026-11-30T00:00:00.000Z" }],
    materials: [{ id: "m1", fileId: "f1", title: "skripsi", fileName: "skripsi.docx", kind: "document", images: [{ fileId: "d1", title: "Gambar 3.2 Activity diagram login (dari skripsi.docx)" }] }],
  };
  let meta: Record<string, unknown> = { operation: "chat", baseRevision: 3, message: "Revisi isi slide" };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => strings.join("?").includes("FROM projects") ? [{ metadata: structuredClone(current) }] : [{ meta: structuredClone(meta), status: "running", control: null, lockToken: "claim" }],
    project: { updateMany: async (args: { data: { metadata: PresentationEnvelope } }) => { current = structuredClone(args.data.metadata); return { count: 1 }; } },
    agentRun: { updateMany: async (args: { data: { meta: Record<string, unknown> } }) => { meta = structuredClone(args.data.meta); return { count: 1 }; } },
    fileUpload: { findFirst: async () => ({ mime: "image/png", size: 2048 }) },
    imageJob: { findFirst: async () => null },
  };
  const saved = { transaction: prisma.$transaction, runFind: prisma.agentRun.findFirst, projectFind: prisma.project.findFirst };
  prisma.$transaction = ((callback: (client: unknown) => Promise<unknown>) => callback(tx)) as typeof prisma.$transaction;
  prisma.agentRun.findFirst = (async () => ({ meta: structuredClone(meta) })) as unknown as typeof prisma.agentRun.findFirst;
  prisma.project.findFirst = (async () => ({ metadata: structuredClone(current) })) as unknown as typeof prisma.project.findFirst;
  t.after(() => { prisma.$transaction = saved.transaction; prisma.agentRun.findFirst = saved.runFind; prisma.project.findFirst = saved.projectFind; });

  const plan = { goal: "Sidang", audience: "Dosen", minutes: 10, density: "ringkas" as const, slides: [{ role: "pembuka", title: "Sidang", point: "p" }], templateId: KIT_TEMPLATES[0].id };
  const refused = await savePresentationPlan("owner", userDeck.id, "run-old", "claim", plan);
  assert.match(JSON.stringify(refused), /Tanyakan dulu lewat askUser/);
  assert.equal(current.plan, undefined, "rencana tidak tersimpan sebelum pengguna ditanya");
  assert.match(JSON.stringify(await savePresentationPlan("owner", userDeck.id, "run-old", "claim", { ...plan, figures: ["bukan-gambar"] })), /Tidak dikenal/);
  assert.equal((await savePresentationPlan("owner", userDeck.id, "run-old", "claim", { ...plan, figures: ["d1"] }) as { success: boolean }).success, true);
  assert.deepEqual((current as PresentationEnvelope).plan?.figures, ["d1"]);
  assert.equal((current as PresentationEnvelope).plan?.runId, "run-old");
  // Giliran berikutnya menulis ulang rencana tanpa figures: jawaban pengguna sebelumnya tetap berlaku.
  assert.equal((await savePresentationPlan("owner", userDeck.id, "run-old", "claim", plan) as { success: boolean }).success, true);
  assert.deepEqual((current as PresentationEnvelope).plan?.figures, ["d1"]);

  // Run baru (bukan penulis rencana) hanya menulis slide: gambar disetujui ditambahkan, template pengguna (korporat) tetap.
  meta = { ...meta, draft: { slides: [slide("cover", "Sidang skripsi"), slide("bullets", "Masalah", ["a", "b"]), slide("closing", "Terima kasih")] } };
  const finished = await finishDraftDeck("owner", userDeck.id, "run-new", "claim", "");
  assert.equal((finished as { success: boolean }).success, true);
  assert.match(JSON.stringify(finished), /menambahkan 1 slide gambar/);
  const staged = (current as PresentationEnvelope).proposal!.deck;
  assert.deepEqual(staged.slides.map((item) => item.layout), ["cover", "bullets", "figure", "closing"]);
  assert.equal(staged.slides[2].art?.fileId, "d1");
  assert.equal(staged.slides[2].art?.role, "cutout");
  assert.equal(staged.design?.kit, "korporat", "template yang dipilih pengguna tidak diganti rencana lama");
  assert.equal(staged.design?.seed, 55, "dekorasi tidak diacak ulang");
});
