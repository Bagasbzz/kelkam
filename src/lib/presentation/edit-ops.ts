/** Operasi hapus di editor slide. Fungsi murni: slide masukan tidak diubah. */
import { isCaption, withoutArt } from "./image-layout";
import type { PresentationSlide, SlideEditTarget } from "./model";

/** Komposisi yang menggambar kartu; tanpa isi satu pun komposisi ini menyisakan kartu kosong. */
const CARD_LAYOUTS: ReadonlySet<PresentationSlide["layout"]> = new Set<PresentationSlide["layout"]>(["cards", "compare", "stats", "process", "agenda", "timeline"]);

/** Buang isi pada `drop`; posisi manual isi lain mengikuti nomor barunya. */
function dropBody(slide: PresentationSlide, drop: ReadonlySet<number>): PresentationSlide {
  if (!drop.size) return slide;
  const body = slide.body.filter((_, i) => !drop.has(i));
  let layout = slide.layout;
  if (!body.length && CARD_LAYOUTS.has(layout)) layout = "bullets";
  // Komposisi figure memakai isi pertama sebagai keterangan; penjelasan tidak boleh berubah menjadi keterangan.
  if (layout === "figure" && drop.has(0) && body.length && !isCaption(body[0])) layout = "photo";
  const adjustments = slide.adjustments?.flatMap((item) => {
    const match = /^body-(\d)$/.exec(item.target);
    if (!match) return [item];
    const at = Number(match[1]);
    if (drop.has(at)) return [];
    const next = at - [...drop].filter((i) => i < at).length;
    return [{ ...item, target: `body-${next}` as SlideEditTarget }];
  });
  const { adjustments: _old, ...rest } = slide;
  void _old;
  return { ...rest, body, layout, ...(layout === slide.layout && adjustments?.length ? { adjustments } : {}) };
}

/** Judul wajib ada di setiap slide, jadi tidak bisa dihapus. */
export const canRemove = (target: SlideEditTarget | null): target is Exclude<SlideEditTarget, "title"> => !!target && target !== "title";

export function removeObject(slide: PresentationSlide, target: SlideEditTarget): PresentationSlide {
  if (!canRemove(target)) return slide;
  if (target === "art") return slide.art ? withoutArt(slide) : slide;
  if (target === "eyebrow") return { ...slide, eyebrow: "", ...(slide.adjustments ? { adjustments: slide.adjustments.filter((item) => item.target !== "eyebrow") } : {}) };
  const index = Number(target.slice(5));
  return index < slide.body.length ? dropBody(slide, new Set([index])) : slide;
}

/** Kartu atau teks yang dikosongkan pengguna dihapus saat disimpan, bukan menggagalkan penyimpanan. */
export function withoutEmptyBody(slide: PresentationSlide): PresentationSlide {
  return dropBody(slide, new Set(slide.body.flatMap((value, i) => value.trim() ? [] : [i])));
}
