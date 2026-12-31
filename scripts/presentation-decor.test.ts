import assert from "node:assert/strict";
import test from "node:test";
import { KIT_TEMPLATES } from "../src/lib/presentation/kits.ts";
import { sceneFor } from "../src/lib/presentation/design.ts";
import { MIN_CONTRAST, textContrast } from "../src/lib/presentation/legibility.ts";
import type { SlideElement } from "../src/lib/presentation/layout.ts";
import { applyTemplate, SAMPLE_SLIDES, shuffleDecor } from "../src/lib/presentation/sample-deck.ts";
import { deckSchema, type PresentationDeck } from "../src/lib/presentation/model.ts";

const deckOf = (template: (typeof KIT_TEMPLATES)[number]): PresentationDeck => ({ id: "00000000-0000-4000-8000-000000000001", title: "Uji dekorasi", theme: "editorial", design: { ...template.design, seed: 7 }, slides: [...SAMPLE_SLIDES] });
/** Hiasan yang posisinya, ukurannya, atau teksturnya terlihat berbeda (kerutan tepi kertas tidak dihitung). */
const look = (element: SlideElement) => element.type === "text" ? "" : [element.type, element.type === "image" ? element.fileId : "", ...[element.x, element.y, element.w, element.h].map((value) => value.toFixed(1))].join("|");
const moved = (before: SlideElement[], after: SlideElement[]) => { const known = new Set(before.map(look)); return after.filter((element) => element.w * element.h > 0.05 && look(element) && !known.has(look(element))).length; };
const content = (elements: SlideElement[]) => elements.filter((element) => element.editKey).map((element) => [element.editKey, ...[element.x, element.y, element.w, element.h].map((value) => value.toFixed(3)), element.type === "text" ? element.text : ""].join("|"));

test("Acak ulang dekorasi mengubah susunan hiasan setiap kali ditekan, tanpa menggeser isi", () => {
  for (const template of KIT_TEMPLATES) {
    let deck = deckOf(template);
    for (let press = 1; press <= 5; press++) {
      const next = { ...deck, design: shuffleDecor(deck.design!, 1000 * press + 13) };
      assert.ok(deckSchema.safeParse(next).success);
      for (const i of [0, 3, 5, 6]) {
        const before = sceneFor(deck, i).elements, scene = sceneFor(next, i), at = `${template.id}/${SAMPLE_SLIDES[i].layout}/${press}`;
        assert.ok(moved(before, scene.elements) >= 2, `${at}: hiasan tidak tampak berubah`);
        assert.deepEqual(content(scene.elements), content(before), `${at}: isi ikut bergeser`);
        scene.elements.forEach((element, k) => { if (element.type === "text") assert.ok(textContrast(scene.elements, k, scene.background) >= MIN_CONTRAST, `${at}: ${element.text}`); });
      }
      deck = next;
    }
  }
});

test("presentasi lama tanpa `decor` tampil dengan susunan asli; ganti template mempertahankan susunan acak", () => {
  const deck = deckOf(KIT_TEMPLATES[0]);
  assert.deepEqual(sceneFor(deck, 3), sceneFor({ ...deck, design: { ...deck.design!, decor: 0 } }, 3));
  const shuffled = { ...deck, design: shuffleDecor(deck.design!, 5) };
  assert.equal(applyTemplate(shuffled, KIT_TEMPLATES[4]).design!.decor, 1);
  assert.equal(shuffleDecor({ ...deck.design!, decor: 999 }, 5).decor, 0);
});
