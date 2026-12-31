import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { canRemove, removeObject, withoutEmptyBody } from "../src/lib/presentation/edit-ops.ts";
import { KIT_TEMPLATES } from "../src/lib/presentation/kits.ts";
import { sceneFor } from "../src/lib/presentation/design.ts";
import { DESIGN_LAYOUT_IDS, slideSchema, type PresentationDeck, type PresentationSlide } from "../src/lib/presentation/model.ts";

const slide = (extra: Partial<PresentationSlide> = {}): PresentationSlide => ({ id: randomUUID(), layout: "cards", title: "Judul", eyebrow: "LABEL", body: ["Satu", "Dua", "Tiga"], notes: "Catatan", source: "", locked: false, ...extra });
const box = { x: 1, y: 2, w: 3, h: 1 };

test("menghapus satu kartu menjaga kartu lain beserta posisi manualnya", () => {
  const item = slide({ adjustments: [{ target: "title", ...box }, { target: "body-1", ...box }, { target: "body-2", ...box, x: 5 }] });
  const copy = structuredClone(item);
  const next = removeObject(item, "body-1");
  assert.deepEqual(next.body, ["Satu", "Tiga"]);
  assert.deepEqual(next.adjustments, [{ target: "title", ...box }, { target: "body-1", ...box, x: 5 }]);
  assert.equal(next.notes, "Catatan");
  assert.deepEqual(item, copy, "slide masukan tidak berubah");
  assert.ok(slideSchema.safeParse(next).success);
});

test("judul tidak bisa dihapus; label, gambar, dan target di luar isi aman", () => {
  const item = slide({ layout: "photo", art: { fileId: "logo", role: "hero", alt: "" } });
  assert.equal(canRemove("title"), false);
  assert.equal(removeObject(item, "title"), item);
  assert.equal(removeObject(item, "body-3"), item);
  assert.equal(removeObject(item, "eyebrow").eyebrow, "");
  const bare = removeObject(item, "art");
  assert.equal(bare.art, undefined);
  assert.notEqual(bare.layout, "photo");
});

test("menghapus keterangan gambar tidak mengubah penjelasan menjadi keterangan", () => {
  const next = removeObject(slide({ layout: "figure", art: { fileId: "a", role: "cutout", alt: "" }, body: ["Gambar 3.1 Alur", "Admin login."] }), "body-0");
  assert.deepEqual(next.body, ["Admin login."]);
  assert.equal(next.layout, "photo");
  assert.ok(next.art);
});

test("kartu kosong dibuang saat disimpan, termasuk bila semuanya kosong, di semua template dan komposisi", () => {
  assert.deepEqual(withoutEmptyBody(slide({ body: ["Satu", "", "  "] })).body, ["Satu"]);
  const full = slide();
  assert.equal(withoutEmptyBody(full), full);
  for (const template of KIT_TEMPLATES) for (const layout of [...DESIGN_LAYOUT_IDS, "cards"] as const) {
    const item = withoutEmptyBody(slide({ layout, body: ["", " ", ""] }));
    assert.ok(slideSchema.safeParse(item).success);
    const deck: PresentationDeck = { id: randomUUID(), title: "Uji", theme: "editorial", design: { ...template.design, seed: 3 }, slides: [slide({ layout: "cover" }), item] };
    const scene = sceneFor(deck, 1);
    assert.equal(scene.elements.some((element) => element.build?.startsWith("body-") || element.group?.startsWith("body-")), false, `${template.id}/${layout}: kartu kosong masih tampil`);
  }
});
