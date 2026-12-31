/**
 * Slide bergambar yang penjelasannya tidak muat dengan ukuran huruf terbaca dipecah menjadi dua:
 * gambar beserta keterangannya, lalu slide berikutnya berisi penjelasan lengkap. Tidak ada teks yang dibuang.
 */
import { splitLabel } from "./content";
import { sceneFor } from "./design";
import { captionAndPoints } from "./image-layout";
import type { PresentationDeck, PresentationSlide } from "./model";

/** Ukuran huruf isi terkecil yang masih nyaman dibaca di layar. */
export const MIN_BODY_PT = 14;

const EXPLAINED: ReadonlySet<PresentationSlide["layout"]> = new Set<PresentationSlide["layout"]>(["figure", "portrait"]);

function explanations(slide: PresentationSlide) {
  // Komposisi figure selalu memakai isi pertama sebagai keterangan gambar.
  return slide.layout === "figure" ? slide.body.map((_, i) => i).slice(1) : captionAndPoints(slide).points;
}

function crowded(deck: PresentationDeck, index: number, points: readonly number[]) {
  const keys = new Set(points.map((i) => `body-${i}`));
  return sceneFor(deck, index).elements.some((element) => element.type === "text" && !!element.editKey && keys.has(element.editKey)
    && (element.fontSize < MIN_BODY_PT || element.y + element.h > 7.5));
}

/** `keep`: slide yang tidak boleh disentuh (terkunci atau tidak diubah pada giliran ini). */
export function splitCrowdedFigures(deck: PresentationDeck, maxSlides: number, keep: (slide: PresentationSlide) => boolean, makeId: () => string = () => globalThis.crypto.randomUUID()): PresentationSlide[] {
  const out: PresentationSlide[] = [];
  deck.slides.forEach((slide, index) => {
    const points = explanations(slide);
    const room = out.length + (deck.slides.length - index) < maxSlides;
    if (!room || slide.locked || !slide.art || !EXPLAINED.has(slide.layout) || !points.length || keep(slide) || !crowded(deck, index, points)) { out.push(slide); return; }
    const text = points.map((i) => slide.body[i]);
    const { adjustments: _moved, ...rest } = slide;
    void _moved;
    out.push({ ...rest, body: slide.body.filter((_, i) => !points.includes(i)) });
    out.push({
      id: makeId(), title: `Penjelasan: ${slide.title}`.slice(0, 120), eyebrow: slide.eyebrow, body: text, notes: "", source: slide.source,
      layout: text.length > 1 && text.every((item) => splitLabel(item).label) ? "cards" : "bullets", locked: false,
    });
  });
  return out;
}
