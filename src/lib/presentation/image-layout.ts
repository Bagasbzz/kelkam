/**
 * Pemilihan komposisi slide bergambar dari rasio gambar (lebar / tinggi), tanpa AI:
 * potret = gambar tinggi di satu sisi, lebar = gambar selebar mungkin dengan teks singkat.
 */
import { splitLabel } from "./content";
import type { PresentationSlide } from "./model";

type Layout = PresentationSlide["layout"];

/** Komposisi yang bertumpu pada gambar; tanpa gambar komposisi ini menyisakan bingkai kosong. */
export const IMAGE_LAYOUTS: ReadonlySet<Layout> = new Set<Layout>(["figure", "photo", "portrait", "wide"]);
/** Komposisi yang menampilkan gambar slide di depan isi. */
export const SHOWS_ART: ReadonlySet<Layout> = new Set<Layout>([...IMAGE_LAYOUTS, "bullets", "split"]);

const PORTRAIT_MAX = 0.85, WIDE_MIN = 1.5, SHORT_TEXT = 170;

/** "Gambar 3.2 ..." adalah keterangan gambar, bukan isi kartu. */
export const isCaption = (value: string | undefined) => /^(?:gambar|tabel|foto|diagram|figure|table)\s+[\d(]/i.test(value ?? "");
/** Keterangan (bila ada) dan indeks poin lainnya. */
export function captionAndPoints(slide: Pick<PresentationSlide, "body">) {
  const caption = isCaption(slide.body[0]) ? 0 : -1;
  return { caption, points: slide.body.map((_, i) => i).filter((i) => i !== caption) };
}

/** Komposisi yang cocok untuk gambar slide ini. Rasio belum diketahui atau bukan komposisi gambar: tidak diubah. */
export function layoutForArt(slide: PresentationSlide): Layout {
  const { art, layout } = slide;
  if (!art || art.role === "background" || !IMAGE_LAYOUTS.has(layout) || !art.ratio) return layout;
  if (art.ratio <= PORTRAIT_MAX) return "portrait";
  const { points } = captionAndPoints(slide);
  const short = points.length <= 2 && points.reduce((sum, i) => sum + slide.body[i].length, 0) <= SHORT_TEXT;
  if (art.ratio >= WIDE_MIN) return short ? "wide" : "figure";
  return layout === "wide" || layout === "portrait" ? (art.role === "cutout" ? "figure" : "photo") : layout;
}

/** Slide tanpa gambar memakai komposisi teks, supaya bingkai gambar lama tidak tertinggal. */
export function withoutArt(slide: PresentationSlide): PresentationSlide {
  const { art: _art, adjustments, ...rest } = slide;
  void _art;
  const layout: Layout = !IMAGE_LAYOUTS.has(slide.layout) ? slide.layout : !slide.body.length ? "quote" : slide.body.length > 1 && slide.body.every((item) => splitLabel(item).label) ? "cards" : "bullets";
  const kept = layout === slide.layout ? adjustments?.filter((item) => item.target !== "art") : undefined;
  return { ...rest, layout, ...(kept?.length ? { adjustments: kept } : {}) };
}
