/**
 * src/lib/server/presentasi/figures.ts
 * -----------------------------------------------------------------------------
 * Gambar dari dokumen/laporan pengguna (diagram, flowchart, tangkapan layar) di slide:
 * - AI wajib menanyakan dulu ke pengguna (setPlan.figures);
 * - gambar yang disetujui pasti masuk deck (bila AI lupa, server menambah slide figure);
 * - gambar dokumen selalu ditampilkan utuh (peran cutout = tidak dipotong).
 */
import { randomUUID } from "node:crypto";
import type { PresentationSlide } from "@/lib/presentation/model";
import { documentFigures, figureDisplayCaption, figureSlideTitle, type DocumentFigure } from "@/lib/presentation/document-figures";
import { MAX_CHAT_SLIDES } from "./state";

export { documentFigures, type DocumentFigure };

/** Komposisi yang menampilkan gambar slide di depan isi. Komposisi lain tidak menampilkan gambar non-latar. */
const SHOWS_ART = new Set<PresentationSlide["layout"]>(["figure", "photo", "bullets", "split"]);
/** Batas aset gambar per deck adalah 12 (`MAX_ART_ASSETS` di art.ts); satu disisakan untuk logo kampus. */
const FIGURE_ASSET_LIMIT = 11;

/** Gambar dokumen tidak boleh terpotong bingkai foto atau samar sebagai latar: perannya selalu cutout. */
export function keepFiguresWhole(slides: readonly PresentationSlide[], figureIds: ReadonlySet<string>): PresentationSlide[] {
  return slides.map((slide) => slide.art && !slide.locked && figureIds.has(slide.art.fileId) && slide.art.role !== "cutout"
    ? { ...slide, art: { ...slide.art, role: "cutout" as const } }
    : slide);
}

/**
 * Gambar yang disetujui pengguna tetapi belum tampil di slide mana pun ditambahkan sebagai slide figure
 * sebelum slide penutup, selama jumlah slide masih di bawah batas.
 */
export function placeApprovedFigures(slides: readonly PresentationSlide[], approved: readonly string[], figures: readonly DocumentFigure[], makeId: () => string = randomUUID) {
  const shown = new Set(slides.flatMap((slide) => slide.art && SHOWS_ART.has(slide.layout) ? [slide.art.fileId] : []));
  const assets = new Set(slides.flatMap((slide) => slide.art ? [slide.art.fileId] : []));
  const out = [...slides];
  const added: string[] = [];
  const skipped: string[] = [];
  for (const fileId of new Set(approved)) {
    const figure = figures.find((item) => item.fileId === fileId);
    if (!figure || shown.has(fileId)) continue;
    const caption = figureDisplayCaption(figure.title);
    if (out.length >= MAX_CHAT_SLIDES || (!assets.has(fileId) && assets.size >= FIGURE_ASSET_LIMIT)) { skipped.push(caption); continue; }
    assets.add(fileId);
    const slide: PresentationSlide = {
      id: makeId(), title: figureSlideTitle(figure.title), eyebrow: "", body: [caption], notes: "", source: "",
      layout: "figure", locked: false, art: { fileId, role: "cutout", alt: caption.slice(0, 300) },
    };
    const closing = out.length > 1 && out[out.length - 1].layout === "closing" ? out.length - 1 : out.length;
    out.splice(closing, 0, slide);
    shown.add(fileId);
    added.push(caption);
  }
  return { slides: out, added, skipped };
}
