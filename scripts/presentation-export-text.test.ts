import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { KIT_TEMPLATES, MIN_BODY_PT } from "../src/lib/presentation/kits.ts";
import { sceneFor } from "../src/lib/presentation/design.ts";
import { exportDeckPptx } from "../src/lib/presentation/export-pptx.ts";
import { SAMPLE_SLIDES } from "../src/lib/presentation/sample-deck.ts";
import { splitCrowdedSlides, splitForExport } from "../src/lib/presentation/split-slides.ts";
import { deckSchema, type PresentationDeck, type PresentationSlide } from "../src/lib/presentation/model.ts";

const LONG = "Pengguna membuka aplikasi lalu memilih menu transaksi, mengisi nominal beserta kategori, dan menyimpan data ke perangkat; sistem kemudian memeriksa kelengkapan isian serta menampilkan ringkasan saldo di beranda.";
const slide = (layout: PresentationSlide["layout"], extra: Partial<PresentationSlide> = {}): PresentationSlide => ({ ...SAMPLE_SLIDES[0], id: crypto.randomUUID(), layout, title: "Alur pencatatan", eyebrow: "", body: [LONG, LONG, LONG, LONG], ...extra });
const deckOf = (slides: PresentationSlide[], template = KIT_TEMPLATES[0]): PresentationDeck => ({ id: crypto.randomUUID(), title: "Uji", theme: "editorial", design: { ...template.design, seed: 7 }, slides });
const open = async (deck: PresentationDeck) => JSZip.loadAsync(await exportDeckPptx(deck));
const xmlOf = (zip: JSZip, name: string) => zip.file(name)!.async("string");
const plain = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((match) => match[1]).join("");

test("teks yang terbungkus menjadi satu paragraf dengan word wrap di PPTX", async () => {
  const deck = deckOf([slide("bullets", { title: "Judul panjang yang pasti terbungkus menjadi lebih dari satu baris di slide", body: [LONG] })], KIT_TEMPLATES.find((item) => item.kit === "korporat"));
  const scene = sceneFor(deck, 0);
  const xml = await xmlOf(await open(deck), "ppt/slides/slide1.xml");
  for (const [i, element] of scene.elements.entries()) {
    if (element.type !== "text") continue;
    const node = xml.match(/<p:sp>[\s\S]*?<\/p:sp>/g)!.find((value) => value.includes(`name="studio-${i}"`))!;
    assert.equal(node.match(/<a:p>/g)?.length, 1, `${element.text.slice(0, 20)}: satu paragraf`);
    assert.doesNotMatch(node, /<a:br/);
    assert.match(node, /<a:bodyPr[^>]*wrap="square"/);
    assert.equal(plain(node), element.text);
    if (element.editKey) assert.ok(element.lines.length > 1, "kasus uji memang terbungkus");
  }
});

test("isi yang tidak muat 14 pt dipecah tanpa kehilangan teks atau urutan", () => {
  const texts = [1, 2, 3, 4].map((n) => `Langkah ${n}: ${LONG.slice(0, 205)}`);
  for (const template of KIT_TEMPLATES) for (const layout of ["cards", "process", "stats", "compare", "agenda", "bullets", "photo", "wide", "section", "quote"] as const) {
    const art = layout === "photo" || layout === "wide" ? { fileId: "gambar-1", role: "hero" as const, alt: "Gambar", ratio: layout === "wide" ? 1.9 : 1.2 } : undefined;
    const deck = deckOf([slide(layout, { body: texts, ...(art ? { art } : {}) })], template);
    const slides = splitForExport(deck), at = `${template.id}/${layout}`;
    assert.deepEqual(slides.flatMap((item) => item.body), texts, `${at}: urutan isi`);
    assert.equal(slides.filter((item) => item.art).length, art ? 1 : 0, `${at}: gambar tetap satu`);
    assert.ok(deckSchema.safeParse({ ...deck, slides }).success, at);
    slides.forEach((item, i) => {
      const elements = sceneFor({ ...deck, slides }, i).elements.filter((element) => element.type === "text" && element.editKey?.startsWith("body-"));
      assert.equal(elements.length, item.body.length, `${at}: semua isi tampil`);
      for (const element of elements) if (element.type === "text") assert.ok(element.fontSize >= MIN_BODY_PT, `${at} slide ${i + 1}: ${element.fontSize} pt`);
    });
  }
});

test("slide yang sudah muat, ukuran manual pengguna, dan presentasi tersimpan tidak diubah", async () => {
  const normal = deckOf([...SAMPLE_SLIDES]);
  assert.deepEqual(splitForExport(normal), normal.slides);
  const manual = slide("cards", { adjustments: [{ target: "body-0", x: 1, y: 2, w: 2, h: 0.6 }] });
  assert.deepEqual(splitForExport(deckOf([manual])), [manual]);
  const locked = deckOf([slide("stats", { locked: true })]), before = JSON.stringify(locked);
  assert.equal(splitCrowdedSlides(locked, 20, () => false).length, 1, "AI tidak memecah slide terkunci");
  const zip = await open(locked);
  assert.ok(Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length > 1, "file unduhan tetap dipecah");
  assert.equal(JSON.stringify(locked), before);
});

test("info sampul yang panjang membungkus dengan 14 pt, tidak mengecil", () => {
  const members = "Disusun oleh: Andi Pratama, Budi Santoso, Citra Lestari, Dewi Anggraini, Eko Saputra, Fitri Handayani";
  for (const template of KIT_TEMPLATES) {
    const deck = deckOf([slide("cover", { title: "Sistem Informasi Peminjaman Buku", body: ["Studi kasus perpustakaan kampus", members, "Program studi: Sistem Informasi"] })], template);
    for (const element of sceneFor(deck, 0).elements) if (element.type === "text" && element.editKey?.startsWith("body-")) assert.ok(element.fontSize >= MIN_BODY_PT && element.y + element.h <= 7.5, `${template.id}: ${element.fontSize} pt`);
  }
});

test("catatan pembicara tidak menulis baris sumber bila sumbernya kosong", async () => {
  const zip = await open(deckOf([slide("bullets", { body: ["Isi."], notes: "Jelaskan pelan.", source: "" }), slide("bullets", { body: ["Isi."], source: "Buku A (2024)" }), slide("bullets", { body: ["Isi."] })]));
  const notes = await Promise.all([1, 2, 3].map(async (n) => plain(await xmlOf(zip, `ppt/notesSlides/notesSlide${n}.xml`))));
  assert.match(notes[0], /Jelaskan pelan\./);
  assert.doesNotMatch(notes[0] + notes[2], /Sumber|Belum dicantumkan/);
  assert.match(notes[1], /Sumber: Buku A \(2024\)/);
});
