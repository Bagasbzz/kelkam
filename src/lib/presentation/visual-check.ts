/**
 * Pemeriksaan visual otomatis sebelum hasil AI ditampilkan: tiap slide disusun dengan perender yang sama dengan
 * pratinjau dan PPTX, lalu posisi huruf, kartu, dan gambarnya diperiksa. Pemeriksaan memakai ukuran huruf asli dari
 * file font, bukan tangkapan layar. Slide bermasalah diperbaiki sendiri bila bisa; slide lain tidak disentuh.
 */
import { sceneFor } from "./design";
import { withoutArt } from "./image-layout";
import { MIN_CONTRAST, textContrast, textLines } from "./legibility";
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Bounds, type SlideElement, type TextElement } from "./layout";
import { splitCrowdedSlides } from "./split-slides";
import type { PresentationDeck, PresentationSlide, SlideEditTarget } from "./model";

export type VisualCode = "text-overflow" | "out-of-slide" | "collision" | "low-contrast" | "missing-text";
export interface VisualIssue { slideId: string; code: VisualCode; targets: SlideEditTarget[]; message: string }

const TOLERANCE = 0.06;
/** Kotak yang dikecilkan pengguna mengecilkan hurufnya tanpa batas; di bawah ini teksnya dianggap tidak muat. */
const MIN_READABLE_PT = 9;
/** Luas tumpang tindih yang masih wajar, mis. sudut kotak huruf yang bersinggungan. */
const TOUCH = 0.04;

const NAMES: Partial<Record<SlideEditTarget, string>> = { title: "judul", eyebrow: "label", art: "gambar" };
const nameOf = (target: SlideEditTarget) => NAMES[target] ?? `isi ke-${Number(target.slice(5)) + 1}`;
const right = (item: Bounds) => item.x + item.w, bottom = (item: Bounds) => item.y + item.h;
const outside = (outer: Bounds, inner: Bounds) => inner.x < outer.x - TOLERANCE || inner.y < outer.y - TOLERANCE || right(inner) > right(outer) + TOLERANCE || bottom(inner) > bottom(outer) + TOLERANCE;
const overlap = (a: Bounds, b: Bounds) => {
  const w = Math.min(right(a), right(b)) - Math.max(a.x, b.x), h = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y);
  return w > TOUCH && h > TOUCH;
};
const centerIn = (outer: Bounds, inner: Bounds) => inner.x + inner.w / 2 > outer.x && inner.x + inner.w / 2 < right(outer) && inner.y + inner.h / 2 > outer.y && inner.y + inner.h / 2 < bottom(outer);
/** Panel dekorasi yang menempel di tepi slide bisa ikut tertandai sebagai kelompok isi pada desain lama. */
const decoration = (element: SlideElement) => element.build !== element.group && (element.x <= 0 || element.y <= 0 || right(element) >= SLIDE_WIDTH || bottom(element) >= SLIDE_HEIGHT);
const filled = (element: SlideElement) => element.type === "shape" && !element.open && (element.opacity ?? 1) > 0.5;

export function checkSlideVisual(deck: PresentationDeck, index: number, slide: PresentationSlide = deck.slides[index]): VisualIssue[] {
  const { elements, background } = sceneFor(deck, index, slide);
  const issues: VisualIssue[] = [];
  const add = (code: VisualCode, targets: SlideEditTarget[], message: string) => {
    if (!issues.some((issue) => issue.code === code && issue.targets.join() === targets.join())) issues.push({ slideId: slide.id, code, targets, message });
  };
  const canvas = { x: 0, y: 0, w: SLIDE_WIDTH, h: SLIDE_HEIGHT };
  const texts = elements.filter((element): element is TextElement & { editKey: SlideEditTarget } => element.type === "text" && !!element.editKey && element.lines.length > 0)
    .map((element) => ({ element, lines: textLines(element) }));
  const art = elements.find((element) => element.type === "image" && element.editKey === "art" && element.role !== "background" && (element.opacity ?? 1) > 0.5);

  for (const [target, value] of [["title", slide.title], ...slide.body.map((value, i) => [`body-${i}`, value])] as [SlideEditTarget, string][]) {
    if (value.trim() && !texts.some(({ element }) => element.editKey === target)) add("missing-text", [target], `Teks ${nameOf(target)} tidak tampil.`);
  }
  for (const { element, lines } of texts) {
    const target = element.editKey, name = nameOf(target);
    if (lines.some((line) => outside(canvas, line))) { add("out-of-slide", [target], `Teks ${name} keluar dari slide.`); continue; }
    // Kartu pemilik teks; kepala kartu dan lencana kecil di dalamnya tidak dihitung sebagai kotak isi.
    const card = elements.filter((item) => item.group === target && filled(item) && !decoration(item) && lines.length > 0 && item.w > element.w * 0.8 && centerIn(item, lines[0])).sort((a, b) => b.w * b.h - a.w * a.h)[0];
    if (element.fontSize < MIN_READABLE_PT || lines.some((line) => bottom(line) > bottom(element) + 0.12 || line.w > element.w + TOLERANCE || (card && outside(card, line)))) add("text-overflow", [target], `Teks ${name} tidak muat di kotaknya.`);
    if (textContrast(elements, elements.indexOf(element), background) < MIN_CONTRAST - 0.01) add("low-contrast", [target], `Teks ${name} kurang kontras dengan latarnya.`);
  }
  if (art && outside(canvas, art)) add("out-of-slide", ["art"], "Gambar keluar dari slide.");

  for (let i = 0; i < texts.length; i++) {
    const a = texts[i], first = a.element.editKey;
    for (const b of texts.slice(i + 1)) {
      if (a.lines.some((line) => b.lines.some((other) => overlap(line, other)))) add("collision", [first, b.element.editKey], `Teks ${nameOf(first)} bertabrakan dengan ${nameOf(b.element.editKey)}.`);
    }
    if (art && a.lines.some((line) => overlap(line, art))) add("collision", [first, "art"], `Teks ${nameOf(first)} menimpa gambar.`);
    // Kartu milik isi lain yang digambar di atas atau di bawah teks ini.
    for (const item of elements) if (item.group && item.group !== first && item.group !== "art" && filled(item) && !decoration(item) && a.lines.some((line) => overlap(line, item))) add("collision", [first, item.group], `Teks ${nameOf(first)} bertabrakan dengan kotak ${nameOf(item.group)}.`);
  }
  return issues;
}

/** Urutan perbaikan dari yang paling sedikit mengubah tampilan. Tidak ada teks atau gambar yang dibuang. */
function* candidates(slide: PresentationSlide, issues: readonly VisualIssue[]): Generator<PresentationSlide> {
  const { adjustments, ...automatic } = slide;
  if (adjustments?.length) {
    const wrong = new Set(issues.flatMap((issue) => issue.targets));
    const kept = adjustments.filter((item) => !wrong.has(item.target));
    if (kept.length && kept.length < adjustments.length) yield { ...automatic, adjustments: kept };
    yield automatic;
  }
  const layouts: PresentationSlide["layout"][] = slide.art && slide.art.role !== "background" ? ["figure", "photo", "bullets"] : withoutArt(slide).layout === "cards" ? ["cards", "bullets"] : ["bullets"];
  if (["cover", "closing", "section", "title"].includes(slide.layout)) return;
  for (const layout of layouts) if (layout !== slide.layout) yield { ...automatic, layout };
}

export interface VisualRepair { slides: PresentationSlide[]; repaired: string[]; remaining: VisualIssue[] }

/** `keep`: slide yang tidak diubah AI pada giliran ini. Slide terkunci tidak pernah disentuh. */
export function repairVisuals(deck: PresentationDeck, keep: (slide: PresentationSlide) => boolean, fixable = true): VisualRepair {
  const repaired: string[] = [], remaining: VisualIssue[] = [];
  const slides = deck.slides.map((slide, index) => {
    if (slide.locked || keep(slide)) return slide;
    const issues = checkSlideVisual(deck, index, slide);
    if (!issues.length) return slide;
    if (fixable) for (const candidate of candidates(slide, issues)) {
      if (checkSlideVisual(deck, index, candidate).length) continue;
      repaired.push(slide.id);
      return candidate;
    }
    remaining.push(...issues);
    return slide;
  });
  return { slides, repaired, remaining };
}

/**
 * Langkah lengkap sebelum hasil AI disimpan: pecah isi yang tidak muat 14 pt, perbaiki slide bermasalah, lalu periksa
 * ulang hasil akhirnya. `split: false` untuk revisi satu slide (jumlah slide tidak boleh berubah).
 */
export function settleVisuals(deck: PresentationDeck, maxSlides: number, keep: (slide: PresentationSlide) => boolean, { split = true, fixable = true } = {}): VisualRepair {
  const divide = (slides: PresentationSlide[]) => split ? splitCrowdedSlides({ ...deck, slides }, maxSlides, keep) : slides;
  const first = repairVisuals({ ...deck, slides: divide(deck.slides) }, keep, fixable);
  if (!first.repaired.length) return first;
  // Tata letak pengganti bisa lebih sempit, jadi isinya dipecah lagi bila perlu.
  const slides = divide(first.slides);
  return { ...repairVisuals({ ...deck, slides }, keep, fixable), repaired: first.repaired };
}

/** Penjelasan untuk AI penulis: slide mana, id-nya, dan apa yang harus diubah. */
export function visualFixMessage(slides: readonly PresentationSlide[], issues: readonly VisualIssue[]): string {
  const lines = slides.flatMap((slide, i) => {
    const own = issues.filter((issue) => issue.slideId === slide.id);
    return own.length ? [`- Slide ${i + 1} (id ${slide.id}, "${slide.title}"): ${own.map((issue) => issue.message).join(" ")}`] : [];
  });
  return `Pemeriksaan visual menolak ${lines.length} slide:\n${lines.join("\n")}\nTulis ulang hanya slide itu dengan id yang sama: ringkas teksnya, pendekkan judul, atau pilih layout yang lebih lapang. Slide lain jangan diubah.`;
}
