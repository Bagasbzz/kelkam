/**
 * Slide yang isinya tidak muat dengan huruf minimal 14 pt dipecah: slide bergambar menjadi gambar lalu penjelasannya,
 * slide lain menjadi dua bagian dengan urutan yang sama. Tidak ada teks yang dibuang.
 */
import { splitLabel } from "./content";
import { sceneFor } from "./design";
import { captionAndPoints } from "./image-layout";
import { MIN_BODY_PT } from "./kits";
import type { PresentationDeck, PresentationSlide } from "./model";

export { MIN_BODY_PT };

type Layout = PresentationSlide["layout"];
/** Gambar tetap di slide pertama, seluruh penjelasannya pindah. */
const EXPLAINED: ReadonlySet<Layout> = new Set<Layout>(["figure", "portrait", "wide"]);
/** Sampul, penutup, pembuka bab, dan kutipan tidak dibagi dua: isi pertama yang muat tetap di sana, sisanya pindah. */
const LEADING: ReadonlySet<Layout> = new Set<Layout>(["cover", "closing", "section", "title", "quote", "statement"]);
/** Nomor urut dibuat dari posisi isi; bila dipecah nomornya mulai lagi dari 1. */
const NUMBERED: ReadonlySet<Layout> = new Set<Layout>(["process", "timeline", "agenda"]);

function explanations(slide: PresentationSlide) {
  // Komposisi figure selalu memakai isi pertama sebagai keterangan gambar.
  return slide.layout === "figure" ? slide.body.map((_, i) => i).slice(1) : captionAndPoints(slide).points;
}

function crowded(deck: PresentationDeck, index: number, slide: PresentationSlide, points: readonly number[]) {
  const keys = new Set(points.map((i) => `body-${i}`));
  return sceneFor(deck, index, slide).elements.some((element) => element.type === "text" && !!element.editKey && keys.has(element.editKey)
    && (element.fontSize < MIN_BODY_PT || element.y + element.h > 7.5));
}

const continued = (title: string) => /\(lanjutan\)$/.test(title) ? title : `${title.slice(0, 108).trimEnd()} (lanjutan)`;
const textLayout = (body: readonly string[]): Layout => body.length > 1 && body.every((item) => splitLabel(item).label) ? "cards" : "bullets";

export interface SplitOptions {
  /** Slide terkunci hanya boleh dipecah di salinan untuk diunduh. */
  includeLocked?: boolean;
  makeId?: () => string;
}

/** `keep`: slide yang tidak boleh disentuh (tidak diubah pada giliran ini). */
export function splitCrowdedSlides(deck: PresentationDeck, maxSlides: number, keep: (slide: PresentationSlide) => boolean, options: SplitOptions = {}): PresentationSlide[] {
  const { includeLocked = false, makeId = () => globalThis.crypto.randomUUID() } = options;
  const out: PresentationSlide[] = [];
  const split = (slide: PresentationSlide, index: number, waiting: number) => {
    const explained = EXPLAINED.has(slide.layout);
    const points = explained ? explanations(slide) : slide.body.map((_, i) => i);
    // Kotak isi yang ukurannya diatur sendiri oleh pengguna dihormati.
    const manual = slide.adjustments?.some((item) => item.target.startsWith("body-"));
    if ((slide.locked && !includeLocked) || manual || !points.length || !crowded(deck, index, slide, points)) { out.push(slide); return; }
    // Langkah bernomor lebih baik tetap utuh dalam satu slide sebagai daftar selebar slide.
    if (NUMBERED.has(slide.layout) && !slide.art) {
      const { adjustments: _moved, ...list } = slide;
      void _moved;
      const whole: PresentationSlide = { ...list, layout: "bullets" };
      if (!crowded(deck, index, whole, points)) { out.push(whole); return; }
    }
    const leading = LEADING.has(slide.layout);
    if (leading && points.length < 2) { out.push(slide); return; }
    let lead = points.length - 1;
    while (leading && lead > 1 && crowded(deck, index, { ...slide, body: slide.body.slice(0, lead) }, points.slice(0, lead))) lead--;
    const half = leading ? lead : explained || (slide.art && points.length === 1) ? 0 : Math.ceil(points.length / 2);
    if (out.length + 2 + waiting > maxSlides || (!explained && !slide.art && points.length < 2)) { out.push(slide); return; }
    const moved = new Set(points.slice(half));
    const body = [...moved].map((i) => slide.body[i]);
    const { art: _art, adjustments, ...rest } = slide;
    void _art;
    const kept = adjustments?.filter((item) => !item.target.startsWith("body-"));
    const first: PresentationSlide = { ...rest, ...(slide.art ? { art: slide.art } : {}), ...(kept?.length ? { adjustments: kept } : {}), body: slide.body.filter((_, i) => !moved.has(i)) };
    const { visual, ...plain } = rest;
    const second: PresentationSlide = {
      ...plain, ...(visual && !slide.art ? { visual } : {}), id: makeId(), body, notes: "", locked: false,
      title: half ? continued(slide.title) : `Penjelasan: ${slide.title}`.slice(0, 120), layout: slide.art || leading || explained ? textLayout(body) : slide.layout,
    };
    if (half && !leading) split(first, index, waiting + 1); else out.push(first);
    split(second, index, waiting);
  };
  deck.slides.forEach((slide, index) => {
    if (keep(slide)) out.push(slide); else split(slide, index, deck.slides.length - index - 1);
  });
  return out;
}

/** Slide untuk file yang diunduh, termasuk slide terkunci dan presentasi lama. */
export const splitForExport = (deck: PresentationDeck) => splitCrowdedSlides(deck, 60, () => false, { includeLocked: true });
