import assert from "node:assert/strict";
import test from "node:test";
import { KIT_TEMPLATES, MIN_LABEL_PT } from "../src/lib/presentation/kits.ts";
import { sceneFor } from "../src/lib/presentation/design.ts";
import { fontLeading, type ShapeElement, type TextElement } from "../src/lib/presentation/layout.ts";
import { SAMPLE_SLIDES } from "../src/lib/presentation/sample-deck.ts";
import type { PresentationDeck } from "../src/lib/presentation/model.ts";

const LABELS = ["Pencatatan transaksi harian mahasiswa", "Keamanan data dan hak akses pengguna", "Sinkronisasi luring ke server kampus", "Pelaporan bulanan otomatis per kategori"];
const cardsScene = (template: (typeof KIT_TEMPLATES)[number], labels: string[]) => {
  const deck: PresentationDeck = { id: "00000000-0000-4000-8000-000000000001", title: "Uji", theme: "editorial", design: { ...template.design, seed: 7 }, slides: [{ ...SAMPLE_SLIDES[5], body: labels.map((label) => `${label}: isi singkat.`) }] };
  return sceneFor(deck, 0);
};
const labelsOf = (scene: ReturnType<typeof sceneFor>, labels: string[]) => labels.map((label) => scene.elements.find((element): element is TextElement => element.type === "text" && element.text === label)!);
const bottom = (element: TextElement) => element.y + element.lines.length * element.fontSize / 72 * element.lineHeight * fontLeading(element.fontFace);

test("judul kartu yang panjang tampil utuh, terbaca, dan tidak menimpa isi di semua template", () => {
  for (const template of KIT_TEMPLATES) for (const count of [2, 3, 4]) {
    const labels = LABELS.slice(0, count), scene = cardsScene(template, labels);
    const found = labelsOf(scene, labels);
    assert.equal(new Set(found.map((label) => label.fontSize)).size, 1, `${template.id}: ukuran judul kartu seragam`);
    found.forEach((label, i) => {
      const at = `${template.id}/${count}/${i}`;
      assert.equal(label.lines.join(" "), labels[i], `${at}: teks judul berkurang`);
      assert.ok(label.fontSize >= MIN_LABEL_PT, `${at}: ${label.fontSize} pt`);
      assert.ok(count > 3 || label.lines.length <= 2, `${at}: ${label.lines.length} baris`);
      const body = scene.elements.find((element) => element.editKey === `body-${i}`) as TextElement;
      assert.ok(bottom(label) <= body.y + 0.01, `${at}: judul menimpa isi`);
    });
  }
});

test("kapsul judul Penelitian Modern memuat semua baris judul (baris kedua dulu biru di atas biru)", () => {
  const template = KIT_TEMPLATES.find((item) => item.kit === "penelitian")!;
  for (const count of [3, 4]) {
    const labels = LABELS.slice(0, count), scene = cardsScene(template, labels);
    for (const label of labelsOf(scene, labels)) {
      const tab = scene.elements.find((element): element is ShapeElement => element.type === "shape" && element.fill === "FFFFFF" && element.x < label.x && element.x + element.w > label.x + label.w && element.y < label.y);
      assert.ok(tab && bottom(label) <= tab.y + tab.h + 0.01, `${label.text}: keluar kapsul`);
      const body = scene.elements.find((element) => element.editKey === `body-${labels.indexOf(label.text)}`)!;
      assert.ok(body.y >= tab.y + tab.h, "isi mulai di bawah kapsul");
    }
  }
});

test("judul kartu pendek tetap satu baris dengan ukuran semula", () => {
  for (const template of KIT_TEMPLATES) for (const label of labelsOf(cardsScene(template, ["Katalog", "Sirkulasi", "Laporan"]), ["Katalog", "Sirkulasi", "Laporan"])) {
    assert.equal(label.lines.length, 1); assert.equal(label.fontSize, 23, template.id);
  }
});
