/**
 * Keterbacaan teks: warna di belakang tiap teks dihitung dari bentuk dan tekstur yang benar-benar digambar di bawahnya,
 * lalu warna teks digeser seperlunya sampai kontrasnya minimal 4,5:1. Berlaku untuk semua template dan warna pilihan AI.
 */
import { builtinAssetOf, type BuiltinAsset } from "./assets";
import { contrast, luminance, mix } from "./color";
import { textWidth, type Bounds, type ShapeElement, type SlideElement, type TextElement } from "./layout";

export const MIN_CONTRAST = 4.5;

/** Rentang terang tekstur bawaan (persentil 10 dan 90), diukur dari file PNG-nya. `soft`: tepinya tembus pandang. */
const TEXTURE_TONES: Record<BuiltinAsset, readonly [number, number, "soft"?]> = {
  denim: [0.27, 0.49], gingham: [0.21, 1], "catair-1": [0.36, 0.59, "soft"], "catair-2": [0.42, 0.59, "soft"], "catair-3": [0.42, 0.57, "soft"],
  "kertas-kusut": [0.8, 1], "kertas-kotak": [0.85, 0.98], "kertas-tua": [0.88, 0.98], glitter: [0.29, 0.44], koran: [0.61, 0.95],
};

type Point = readonly [number, number];

function insidePolygon(points: readonly Point[], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i], [bx, by] = points[j];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

function covers(element: SlideElement, [x, y]: Point) {
  const u = (x - element.x) / element.w, v = (y - element.y) / element.h;
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return false;
  const round = element.type === "image" ? element.mask === "ellipse" : element.type === "shape" && element.shape === "ellipse";
  if (round) return (u - 0.5) ** 2 + (v - 0.5) ** 2 <= 0.25;
  const points = element.type === "image" ? (element.mask as readonly Point[] | undefined) : element.type === "shape" && element.shape === "polygon" ? element.points : undefined;
  return points ? insidePolygon(points, u, v) : true;
}

function fillAt(element: ShapeElement, [x, y]: Point) {
  const { gradient } = element, opacity = element.opacity ?? 1;
  if (!gradient) return { color: element.fill, opacity };
  const rad = gradient.angle * Math.PI / 180;
  const t = Math.min(1, Math.max(0, 0.5 + ((x - element.x) / element.w - 0.5) * Math.cos(rad) + ((y - element.y) / element.h - 0.5) * Math.sin(rad)));
  return { color: mix(element.fill, gradient.to, t), opacity: opacity + ((gradient.toOpacity ?? 1) - opacity) * t };
}

/** Warna tergelap dan terterang yang mungkin tampil di satu titik, di bawah elemen ke-`upTo`. null: tertutup foto (isinya tidak diketahui). */
export function colorsBehind(elements: readonly SlideElement[], upTo: number, background: string, point: Point): readonly string[] | null {
  let colors: string[] = [background], unknown = false;
  for (let i = 0; i < upTo; i++) {
    const element = elements[i];
    if (element.type === "text" || element.type === "line" || (element.type === "shape" && element.open) || !covers(element, point)) continue;
    let next: string[];
    if (element.type === "shape") {
      const { color, opacity } = fillAt(element, point);
      if (opacity <= 0) continue;
      if (opacity > 0.8) unknown = false;
      next = colors.map((under) => mix(under, color, opacity));
    } else {
      const asset = builtinAssetOf(element.fileId), opacity = element.opacity ?? 1;
      if (!asset && opacity > 0.5) { unknown = true; continue; }
      const [low, high, soft] = asset ? TEXTURE_TONES[asset] : [0.2, 0.8] as const;
      const tint = element.tint ?? { dark: "000000", light: "FFFFFF" };
      next = [low, high].flatMap((tone) => colors.map((under) => mix(under, mix(tint.dark, tint.light, tone), opacity)));
      if (soft) next.push(...colors);
      else if (asset && opacity > 0.8) unknown = false;
    }
    next.sort((a, b) => luminance(a) - luminance(b));
    colors = next.length > 2 ? [next[0], next[next.length - 1]] : next;
  }
  return unknown ? null : colors;
}

/** Kotak tiap baris yang benar-benar terisi huruf. */
export function textLines(element: TextElement): Bounds[] {
  const size = element.fontSize / 72;
  return element.lines.map((line, i) => {
    const w = Math.min(element.w, textWidth(line, element.fontSize, element.fontFace, element.bold, element.spacing ?? 0));
    const x = element.align === "center" ? element.x + (element.w - w) / 2 : element.align === "right" ? element.x + element.w - w : element.x;
    return { x, y: element.y + i * size * element.lineHeight + size * 0.25, w, h: size * 0.8 };
  });
}

const outlineOf = (element: SlideElement) => (element.type === "image" && Array.isArray(element.mask) ? element.mask
  : element.type === "shape" && element.shape === "polygon" ? element.points : undefined) as readonly Point[] | undefined;

/** Bentuk yang tepinya tidak melintasi baris disederhanakan: dibuang bila di luar, menjadi kotak polos bila menutup seluruhnya. */
function simplify(element: SlideElement, line: Bounds): SlideElement | null {
  const points = outlineOf(element);
  if (!points) return element;
  const at = (p: Point) => [element.x + p[0] * element.w, element.y + p[1] * element.h] as const;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = at(points[i]), [bx, by] = at(points[j]);
    if (Math.max(ax, bx) >= line.x && Math.min(ax, bx) <= line.x + line.w && Math.max(ay, by) >= line.y && Math.min(ay, by) <= line.y + line.h) return element;
  }
  if (!covers(element, [line.x + line.w / 2, line.y + line.h / 2])) return null;
  return element.type === "image" ? { ...element, mask: undefined } : { ...element, shape: "rect", points: undefined } as ShapeElement;
}
/** Warnanya sama di sepanjang baris. */
const uniform = (element: SlideElement, line: Bounds) => !outlineOf(element) && !(element.type === "shape" && (element.gradient || element.shape === "ellipse")) && !(element.type === "image" && element.mask === "ellipse")
  && element.x <= line.x && element.y <= line.y && element.x + element.w >= line.x + line.w && element.y + element.h >= line.y + line.h;

/** Warna di belakang huruf sebuah teks, diambil dari beberapa titik di setiap barisnya. */
export function textBackdrop(elements: readonly SlideElement[], index: number, background: string): string[] {
  const element = elements[index] as TextElement;
  const found = new Set<string>();
  const under = elements.slice(0, index).filter((item) => item.type !== "text" && item.type !== "line");
  for (const line of textLines(element)) {
    const near = under.filter((item) => item.x < line.x + line.w && line.x < item.x + item.w && item.y < line.y + line.h && line.y < item.y + item.h).flatMap((item) => simplify(item, line) ?? []);
    const even = near.every((item) => uniform(item, line));
    // Hiasan kecil hanya menyentuh sebagian baris, jadi titiknya rapat (sekitar satu huruf) dan di tiga ketinggian.
    const columns = !even ? Math.max(6, Math.ceil(line.w / 0.2)) : 0;
    for (let n = 0; n <= columns; n++) for (const v of !even ? [0.1, 0.5, 0.9] : [0.5]) {
      for (const color of colorsBehind(near, near.length, background, [line.x + line.w * (0.01 + 0.98 * n / (columns || 1)), line.y + line.h * v]) ?? []) found.add(color);
    }
  }
  return [...found];
}

const lowest = (color: string, behind: readonly string[]) => Math.min(...behind.map((item) => contrast(color, item)));

/** `color` bila sudah terbaca di atas semua `behind`; selain itu digelapkan atau diterangkan sesedikit mungkin. */
export function legibleOn(color: string, behind: readonly string[]): string {
  if (!behind.length || lowest(color, behind) >= MIN_CONTRAST) return color;
  let best = color;
  for (let step = 1; step <= 20; step++) for (const end of ["000000", "FFFFFF"]) {
    const next = mix(color, end, step / 20);
    if (lowest(next, behind) >= MIN_CONTRAST) return next;
    if (lowest(next, behind) > lowest(best, behind)) best = next;
  }
  return best;
}

/** Kontras terendah sebuah teks terhadap warna di belakangnya. Huruf bergaris tepi dinilai terhadap garis tepinya. */
export function textContrast(elements: readonly SlideElement[], index: number, background: string): number {
  const element = elements[index] as TextElement;
  const behind = element.outline ? [element.outline.color] : textBackdrop(elements, index, background);
  return behind.length ? Math.min(lowest(element.color, behind), element.accent ? lowest(element.accent.color, behind) : Infinity) : Infinity;
}

/** Dipanggil perender setelah semua elemen (termasuk yang digeser pengguna) berada di posisi akhirnya. */
export function ensureLegible(elements: SlideElement[], background: string): void {
  for (const element of [...elements]) {
    if (element.type !== "text" || !element.lines.length) continue;
    const index = elements.indexOf(element);
    if (element.outline) { element.outline = { ...element.outline, color: legibleOn(element.outline.color, [element.color]) }; continue; }
    const behind = textBackdrop(elements, index, background), original = element.color;
    element.color = legibleOn(element.color, behind);
    if (element.accent) element.accent = { ...element.accent, color: legibleOn(element.accent.color, behind) };
    if (textContrast(elements, index, background) >= MIN_CONTRAST) continue;
    // Teks melintasi bidang terang dan gelap sekaligus: tidak ada satu warna yang terbaca, jadi diberi alas polos.
    const lines = textLines(element), x = Math.min(...lines.map((line) => line.x)), right = Math.max(...lines.map((line) => line.x + line.w));
    // Alas berwarna sama dengan slide hanya terlihat di atas hiasan; warna polos dipakai bila itu pun tidak cukup.
    const wanted = legibleOn(original, [background]);
    const fill = contrast(wanted, background) >= 5.5 ? background : luminance(element.color) > 0.4 ? "1A1A1A" : "FFFFFF";
    elements.splice(index, 0, { type: "shape", shape: "roundRect", x: x - 0.1, y: element.y - 0.02, w: right - x + 0.2, h: lines.length * element.fontSize / 72 * element.lineHeight + 0.06, fill, opacity: 0.9, ...(element.build ? { build: element.build } : {}), ...(element.editKey ? { group: element.editKey } : {}) });
    const plate = textBackdrop(elements, index + 1, background);
    element.color = legibleOn(fill === background ? wanted : element.color, plate);
    if (element.accent) element.accent = { ...element.accent, color: legibleOn(element.accent.color, plate) };
  }
}
