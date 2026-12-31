import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { KIT_TEMPLATES } from "../src/lib/presentation/kits.ts";
import { sceneFor } from "../src/lib/presentation/design.ts";
import { adjustSlideElement, boundsInGroup, groupBounds, type Bounds, type SlideElement, type SlideScene } from "../src/lib/presentation/layout.ts";
import { captionAndPoints, layoutForArt, withoutArt } from "../src/lib/presentation/image-layout.ts";
import { MIN_BODY_PT, splitCrowdedFigures } from "../src/lib/presentation/split-slides.ts";
import { enforceAiDeck } from "../src/lib/server/presentasi/state.ts";
import { deckSchema, type PresentationDeck, type PresentationSlide, type SlideEditTarget } from "../src/lib/presentation/model.ts";

const CARDS = ["Sederhana: tiga ketukan untuk mencatat transaksi.", "Luring: data tersimpan tanpa internet.", "Aman: PIN untuk membuka aplikasi."];
const slide = (layout: PresentationSlide["layout"], extra: Partial<PresentationSlide> = {}): PresentationSlide => ({ id: randomUUID(), layout, title: "Analisis Laporan Keuangan Mahasiswa", eyebrow: "", body: CARDS, notes: "", source: "", locked: false, ...extra });
const image = (ratio?: number, role: "hero" | "cutout" = "cutout") => ({ fileId: "gambar-1", role, alt: "Gambar", ...(ratio ? { ratio } : {}) });
const deckOf = (template: (typeof KIT_TEMPLATES)[number], slides: PresentationSlide[]): PresentationDeck => ({ id: randomUUID(), title: "SakuRapi", theme: "editorial", design: { ...template.design, seed: 7, institution: "Universitas Contoh" }, slides });
const members = (scene: SlideScene, target: SlideEditTarget) => scene.elements.filter((element) => element.editKey === target || element.group === target);
const main = (scene: SlideScene, target: SlideEditTarget) => scene.elements.find((element) => element.editKey === target)!;
const overlap = (a: Bounds, b: Bounds, slack = 0.03) => a.x + slack < b.x + b.w && b.x + slack < a.x + a.w && a.y + slack < b.y + b.h && b.y + slack < a.y + a.h;
/** Area teks yang benar-benar terisi (kotak teks bisa lebih tinggi dari isinya). */
const inked = (element: SlideElement): Bounds => element.type === "text" ? { x: element.x, y: element.y, w: element.w, h: Math.min(element.h, element.lines.length * element.fontSize / 72 * element.lineHeight) } : element;

test("kartu, judul kartu, dan isinya bergeser sebagai satu kelompok di semua template", () => {
  for (const template of KIT_TEMPLATES) for (const layout of ["cards", "compare", "stats", "agenda", "bullets", "process"] as const) {
    const item = slide(layout);
    const before = sceneFor(deckOf(template, [item]), 0, item);
    const group = members(before, "body-1");
    assert.ok(group.length >= 2, `${template.id}/${layout}: kartu harus satu kelompok`);
    const text = main(before, "body-1");
    const moved = adjustSlideElement(item, "body-1", { x: text.x - 0.3, y: text.y - 0.2, w: text.w, h: text.h });
    const after = members(sceneFor(deckOf(template, [moved]), 0, moved), "body-1");
    assert.equal(after.length, group.length);
    after.forEach((element, i) => {
      assert.ok(Math.abs(element.x - group[i].x + 0.3) < 0.002 && Math.abs(element.y - group[i].y + 0.2) < 0.002, `${template.id}/${layout}: elemen ${i} tertinggal`);
      assert.ok(Math.abs(element.w - group[i].w) < 0.002);
    });
  }
});

test("mengecilkan kartu ikut mengecilkan judul dan isi, semuanya tetap di dalam kartu", () => {
  for (const template of KIT_TEMPLATES) {
    const item = slide("cards");
    const scene = sceneFor(deckOf(template, [item]), 0, item);
    const from = groupBounds(scene.elements, "body-0")!;
    const target = { x: from.x, y: from.y, w: from.w * 0.8, h: from.h * 0.8 };
    const resized = adjustSlideElement(item, "body-0", boundsInGroup(main(scene, "body-0"), from, target));
    const after = members(sceneFor(deckOf(template, [resized]), 0, resized), "body-0");
    for (const element of after) assert.ok(element.x >= target.x - 0.01 && element.x + element.w <= target.x + target.w + 0.01 && element.y + element.h <= target.y + target.h + 0.01, template.id);
    const texts = after.filter((element) => element.type === "text").map(inked).sort((a, b) => a.y - b.y);
    for (let i = 1; i < texts.length; i++) assert.ok(!overlap(texts[i - 1], texts[i]), `${template.id}: judul kartu menimpa isi`);
  }
});

test("bingkai dan keterangan ikut gambar; tidak ada bingkai lama yang tertinggal", () => {
  for (const template of KIT_TEMPLATES) for (const layout of ["photo", "bullets", "figure", "portrait", "wide"] as const) {
    const item = slide(layout, { body: ["Gambar 3.1 Activity diagram", "Alur dimulai dari admin."], art: image(1, "hero") });
    const before = sceneFor(deckOf(template, [item]), 0, item);
    const art = main(before, "art");
    const moved = adjustSlideElement(item, "art", { x: art.x + (art.x > 6 ? -0.4 : 0.4), y: art.y, w: art.w, h: art.h });
    const after = sceneFor(deckOf(template, [moved]), 0, moved);
    const dx = main(after, "art").x - art.x;
    assert.ok(Math.abs(dx) > 0.05, `${template.id}/${layout}`);
    const parts = members(before, "art");
    members(after, "art").forEach((element, i) => assert.ok(Math.abs(element.x - parts[i].x - dx) < 0.002, `${template.id}/${layout}: bingkai tertinggal`));
    if (layout === "figure" || layout === "portrait" || layout === "wide") assert.ok(Math.abs(main(after, "body-0").x - main(before, "body-0").x - dx) < 0.002, `${template.id}/${layout}: keterangan tertinggal`);
    const cleared = withoutArt(item);
    assert.equal(cleared.art, undefined);
    assert.ok(!["photo", "figure", "portrait", "wide"].includes(cleared.layout), "komposisi gambar diganti saat gambarnya dihapus");
    assert.equal(sceneFor(deckOf(template, [cleared]), 0, cleared).elements.some((element) => element.group === "art" || element.build === "art"), false);
  }
});

test("judul yang digeser tidak menutupi label kampus dan kelompok tidak keluar dari slide", () => {
  let labels = 0;
  for (const template of KIT_TEMPLATES) for (const layout of ["cover", "cards"] as const) {
    let item = slide(layout);
    const scene = sceneFor(deckOf(template, [item]), 0, item);
    const label = scene.elements.find((element) => element.reserved);
    const title = main(scene, "title");
    item = adjustSlideElement(item, "title", { x: label ? Math.min(label.x, 13.3 - title.w) : 8, y: 0, w: title.w, h: title.h });
    const after = sceneFor(deckOf(template, [item]), 0, item);
    const reserved = after.elements.find((element) => element.reserved);
    if (reserved) { labels += 1; assert.ok(!overlap(groupBounds(after.elements, "title")!, reserved), `${template.id}/${layout}`); }
    const box = groupBounds(after.elements, "title")!;
    assert.ok(box.x >= -0.4 && box.x + box.w <= 13.75 && box.y + box.h <= 7.6, `${template.id}/${layout}`);
  }
  assert.ok(labels >= 3, "label kampus dikenali");
});

test("komposisi potret dan lebar terbaca di semua template tanpa tumpang tindih", () => {
  const bodies = [
    { layout: "portrait" as const, ratio: 0.5, body: CARDS },
    { layout: "portrait" as const, ratio: 0.75, body: ["Gambar 3.1 Tampilan beranda", ...CARDS] },
    { layout: "wide" as const, ratio: 2.6, body: ["Gambar 3.2 Arsitektur sistem", "Data mengalir dari aplikasi ke server.", "Semua akses melewati login."] },
    { layout: "wide" as const, ratio: 1.6, body: ["Alur kerja dari awal sampai akhir."] },
  ];
  for (const template of KIT_TEMPLATES) for (const { layout, ratio, body } of bodies) for (const flip of [0, 1]) {
    const item = slide(layout, { body, art: image(ratio) });
    const deck = deckOf(template, [slide("quote"), item]);
    const scene = sceneFor(flip ? deck : { ...deck, slides: [item] }, flip, item);
    const name = `${template.id}/${layout}/${ratio}/${flip}`;
    const art = main(scene, "art");
    assert.ok(Math.abs(art.w / art.h - ratio) < 0.02 * ratio + 0.02, `${name}: bingkai mengikuti rasio gambar`);
    if (layout === "wide") assert.ok(art.w >= (ratio >= 2 ? 6 : 5), `${name}: gambar lebar hanya ${art.w.toFixed(1)} inci`);
    else assert.ok(art.h >= 3.9, `${name}: gambar potret hanya ${art.h.toFixed(1)} inci`);
    const texts = scene.elements.filter((element) => element.type === "text" && (element.editKey || element.group));
    for (const [i, element] of texts.entries()) {
      if (element.type !== "text") continue;
      const caption = element.editKey === "body-0" && captionAndPoints(item).caption === 0;
      assert.ok(element.fontSize >= (caption ? 10 : 13), `${name}: ${element.editKey} ${element.fontSize} pt`);
      const box = inked(element);
      assert.ok(box.x >= 0 && box.x + box.w <= 13.34 && box.y + box.h <= 7.5, `${name}: teks keluar slide`);
      assert.ok(!overlap(box, art), `${name}: ${element.editKey} menimpa gambar`);
      for (const other of texts.slice(i + 1)) assert.ok(!overlap(box, inked(other)), `${name}: ${element.text} menimpa ${other.type === "text" ? other.text : ""}`);
    }
  }
});

test("komposisi dipilih dari rasio gambar", () => {
  const pick = (ratio: number | undefined, layout: PresentationSlide["layout"], body = ["Satu kalimat."]) => layoutForArt(slide(layout, { body, art: image(ratio) }));
  assert.equal(pick(0.5, "photo"), "portrait");
  assert.equal(pick(0.5, "wide"), "portrait");
  assert.equal(pick(2.4, "photo"), "wide");
  assert.equal(pick(2.4, "figure", CARDS), "figure", "teks panjang tetap di samping gambar");
  assert.equal(pick(1.1, "wide"), "figure");
  assert.equal(pick(undefined, "photo"), "photo", "deck lama tanpa rasio tidak berubah");
  assert.equal(pick(0.5, "cards"), "cards");
});

test("AI tidak bisa mengirim koordinat; posisi pengguna bertahan hanya bila komposisinya sama", () => {
  const item = adjustSlideElement(slide("cards"), "title", { x: 1, y: 1, w: 6, h: 1 });
  const current = deckOf(KIT_TEMPLATES[0], [item]);
  const operation = { operation: "chat" as const, baseRevision: 1, message: "Rapikan" };
  const forged = { ...item, adjustments: [{ target: "title" as const, x: 0, y: 0, w: 13, h: 1 }] };
  const run = (next: PresentationSlide) => enforceAiDeck(current, { ...current, slides: [next] }, operation as never).slides[0];
  assert.deepEqual(run(forged).adjustments, item.adjustments);
  assert.equal(run({ ...forged, layout: "bullets" }).adjustments, undefined);
  assert.equal(run({ ...forged, id: randomUUID() }).adjustments, undefined);
});

test("presentasi lama (tanpa kit dan dengan posisi manual) tetap terbuka", () => {
  for (const design of [undefined, { ...KIT_TEMPLATES[0].design, kit: undefined, seed: 3 }]) for (const layout of ["cards", "split", "figure", "portrait", "wide"] as const) {
    const item = adjustSlideElement(slide(layout, { art: image() }), "body-0", { x: 1, y: 4, w: 4, h: 1 });
    const deck = deckSchema.parse(JSON.parse(JSON.stringify({ id: randomUUID(), title: "Lama", theme: "editorial", slides: [item], ...(design ? { design } : {}) })));
    const scene = sceneFor(deck, 0, deck.slides[0]);
    assert.ok(main(scene, "body-0"), layout);
    assert.ok(scene.elements.every((element) => [element.x, element.y, element.w, element.h].every(Number.isFinite)));
  }
});

const LONG = "Pengguna membuka aplikasi lalu memilih menu transaksi, mengisi nominal beserta kategori, dan menyimpan data ke perangkat; sistem kemudian memeriksa kelengkapan isian serta menampilkan ringkasan saldo di beranda.";
const figure = (points: string[], title = "Activity Diagram Login") => slide("figure", { title, body: ["Gambar 3.2 Activity diagram login", ...points], art: image(1.2) });

test("gambar dengan tiga kartu tetap di dalam slide di semua template", () => {
  for (const template of KIT_TEMPLATES) for (const points of [["Admin login.", "Admin memilih menu data.", "Sistem menyimpan data."], CARDS, [LONG, LONG, LONG]]) for (const title of ["Activity Diagram Login", LONG.slice(0, 85)]) {
    const item = figure(points, title);
    const scene = sceneFor(deckOf(template, [item]), 0, item);
    const boxes = (["body-1", "body-2", "body-3"] as const).map((target) => groupBounds(scene.elements, target)!);
    for (const [i, box] of boxes.entries()) {
      assert.ok(box && box.y + box.h <= 7.3 && box.x + box.w <= 13.34, `${template.id}: kartu ${i + 1} keluar slide (${(box.y + box.h).toFixed(2)})`);
      assert.ok(!overlap(box, main(scene, "art")), `${template.id}: kartu ${i + 1} menimpa gambar`);
      // Selotip hiasan boleh menyentuh tepi kartu sebelumnya; teksnya tidak boleh tertutup.
      if (i) for (const element of members(scene, `body-${i}` as SlideEditTarget)) if (element.type === "text") assert.ok(!overlap(inked(element), box), `${template.id}: kartu ${i + 1} menimpa teks kartu sebelumnya`);
    }
  }
});

test("penjelasan gambar yang terlalu panjang dipecah ke slide berikutnya tanpa kehilangan teks", () => {
  for (const template of KIT_TEMPLATES) {
    const crowded = figure([LONG, LONG, LONG]), short = figure(["Admin login.", "Sistem menyimpan data."]), locked = { ...figure([LONG, LONG, LONG]), locked: true };
    const deck = deckOf(template, [crowded, short, locked]);
    const out = splitCrowdedFigures(deck, 20, () => false);
    assert.equal(out.length, 4, template.id);
    assert.deepEqual(out[0].body, ["Gambar 3.2 Activity diagram login"]);
    assert.equal(out[0].art?.fileId, "gambar-1");
    assert.deepEqual(out[1].body, [LONG, LONG, LONG]);
    assert.equal(out[2], short);
    assert.equal(out[3], locked, "slide terkunci tidak disentuh");
    assert.ok(deckSchema.safeParse({ ...deck, slides: out }).success);
    const scene = sceneFor({ ...deck, slides: out }, 1);
    for (const element of scene.elements) if (element.type === "text" && element.editKey?.startsWith("body")) assert.ok(element.fontSize >= MIN_BODY_PT, `${template.id}: ${element.fontSize} pt`);
    assert.equal(splitCrowdedFigures(deck, 3, () => false).length, 3, "batas jumlah slide dipatuhi");
    assert.equal(splitCrowdedFigures(deck, 20, () => true).length, 3, "slide yang tidak diubah dibiarkan");
  }
});
