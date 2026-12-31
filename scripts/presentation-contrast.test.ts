import assert from "node:assert/strict";
import test from "node:test";
import { KIT_TEMPLATES } from "../src/lib/presentation/kits.ts";
import { contrast, sceneFor } from "../src/lib/presentation/design.ts";
import { colorsBehind, legibleOn, MIN_CONTRAST, textContrast, textLines } from "../src/lib/presentation/legibility.ts";
import type { SlideScene, TextElement } from "../src/lib/presentation/layout.ts";
import { SAMPLE_SLIDES } from "../src/lib/presentation/sample-deck.ts";
import { createStarterDeck, FRAME_STYLES, PALETTE_IDS, THEME_IDS, type DeckDesign, type PresentationDeck } from "../src/lib/presentation/model.ts";

const deckOf = (design: DeckDesign): PresentationDeck => ({ id: "00000000-0000-4000-8000-000000000001", title: "Uji kontras", theme: "editorial", design, slides: [...SAMPLE_SLIDES] });
const PALETTES: Record<string, Partial<DeckDesign>> = {
  bawaan: {},
  terang: { background: "FFFFFF", surface: "FFFFFF", text: "FFFFFF", primary: "F2B8C6", accent: "FFE08A" },
  gelap: { background: "0B0F1A", surface: "111827", text: "101010", primary: "101828", accent: "1F2937" },
  "terang-gelap": { background: "FAFAFA", surface: "0E2A5C", text: "FAFAFA", primary: "0E2A5C", accent: "FDE68A" },
  sedang: { background: "808080", surface: "8A8A8A", text: "7A7A7A", primary: "6E8B7B", accent: "C08457" },
};
function weakest(scene: SlideScene, at: string) {
  scene.elements.forEach((element, i) => {
    if (element.type !== "text") return;
    const ratio = textContrast(scene.elements, i, scene.background);
    assert.ok(ratio >= MIN_CONTRAST, `${at}: "${element.text.slice(0, 30)}" #${element.color} kontras ${ratio.toFixed(2)}`);
  });
}

test("semua teks di semua template punya kontras minimal 4,5:1 dengan warna di belakangnya", () => {
  for (const template of KIT_TEMPLATES) for (const [name, colors] of Object.entries(PALETTES)) {
    const deck = deckOf({ ...template.design, ...colors, seed: 7, institution: "Universitas Contoh" });
    deck.slides.forEach((slide, i) => weakest(sceneFor(deck, i), `${template.id}/${name}/${slide.layout}`));
  }
});

test("presentasi lama (tanpa kit dan tanpa desain) juga terbaca", () => {
  for (const frame of FRAME_STYLES) for (const [name, colors] of Object.entries(PALETTES)) {
    const { kit: _kit, ...design } = KIT_TEMPLATES[4].design; void _kit;
    const deck = deckOf({ ...design, ...colors, frame, seed: 11 });
    deck.slides.forEach((slide, i) => weakest(sceneFor(deck, i), `${frame}/${name}/${slide.layout}`));
  }
  for (const theme of THEME_IDS) for (const palette of PALETTE_IDS) {
    const deck = { ...createStarterDeck(theme), palette };
    deck.slides.forEach((slide, i) => weakest(sceneFor(deck, i), `${theme}/${palette}/${slide.layout}`));
  }
});

test("Korporat Navy dengan latar terang tidak lagi menulis teks putih di kartu putih", () => {
  const deck = deckOf({ ...KIT_TEMPLATES.find((item) => item.kit === "korporat")!.design, ...PALETTES.terang, seed: 7 });
  const scene = sceneFor(deck, SAMPLE_SLIDES.findIndex((slide) => slide.layout === "cards"));
  for (const element of scene.elements) if (element.type === "text") assert.ok(contrast(element.color, "FFFFFF") >= MIN_CONTRAST, element.text);
});

test("warna yang sudah terbaca tidak diubah; warna di belakang mengikuti bentuk, gradien, dan foto", () => {
  assert.equal(legibleOn("0E2A5C", ["FFFFFF"]), "0E2A5C");
  assert.ok(contrast(legibleOn("F2B8C6", ["FFFFFF"]), "FFFFFF") >= MIN_CONTRAST);
  const box = { x: 1, y: 1, w: 4, h: 2 };
  assert.deepEqual(colorsBehind([{ type: "shape", shape: "rect", fill: "FF0000", ...box }], 1, "FFFFFF", [2, 2]), ["FF0000"]);
  assert.deepEqual(colorsBehind([{ type: "shape", shape: "rect", fill: "FF0000", ...box }], 1, "FFFFFF", [8, 2]), ["FFFFFF"]);
  assert.deepEqual(colorsBehind([{ type: "shape", shape: "ellipse", fill: "FF0000", ...box }], 1, "FFFFFF", [1.05, 1.05]), ["FFFFFF"], "pojok elips tidak tertutup");
  assert.deepEqual(colorsBehind([{ type: "shape", shape: "rect", fill: "000000", gradient: { to: "FFFFFF", angle: 0 }, ...box }], 1, "FF0000", [3, 2]), ["808080"]);
  assert.equal(colorsBehind([{ type: "image", fileId: "foto", role: "hero", alt: "", crop: "cover", ...box }], 1, "FFFFFF", [2, 2]), null);
  const scene = sceneFor(deckOf({ ...KIT_TEMPLATES[4].design, seed: 7 }), 0);
  assert.equal((scene.elements.find((element) => element.editKey === "title") as TextElement).color, "FFFFFF", "warna judul bawaan tetap");
});

test("hiasan kecil di ujung baris ikut dihitung: teks yang menimpanya tetap terbaca", () => {
  const long = "Pengguna membuka aplikasi lalu memilih menu transaksi, mengisi nominal beserta kategori, dan menyimpan data ke perangkat; sistem kemudian memeriksa kelengkapan isian.";
  for (const template of KIT_TEMPLATES) for (const index of [0, 1]) {
    const slide = { ...SAMPLE_SLIDES[1], layout: "bullets" as const, body: [long, long, long, long] };
    const deck = { id: "uji", title: "Uji", theme: "editorial" as const, design: { ...template.design, seed: 7 }, slides: [slide, { ...slide, id: "kedua" }] };
    const scene = sceneFor(deck, index);
    scene.elements.forEach((element, i) => {
      if (element.type !== "text" || !element.lines.length || element.outline) return;
      for (const line of textLines(element)) for (let u = 0; u <= 1; u += 0.01) for (const color of colorsBehind(scene.elements, i, scene.background, [line.x + line.w * u, line.y + line.h / 2]) ?? []) {
        // Titik uji lebih rapat daripada titik yang diperiksa perender; tepi hiasan diberi kelonggaran kecil.
        assert.ok(contrast(element.color, color) >= MIN_CONTRAST || contrast(element.accent?.color ?? element.color, color) >= MIN_CONTRAST, `${template.id} slide ${index + 1} ${element.editKey}: ${element.color} di atas ${color}`);
      }
    });
  }
});
