/**
 * src/lib/uml/edge-route.ts
 * -----------------------------------------------------------------------------
 * Routing garis + tata letak label edge, dipakai BERSAMA oleh editor
 * (components/diagram/Edge.tsx) dan renderer laporan (render-svg.ts) supaya
 * gambar di UML Builder = gambar di DOCX.
 *
 * Label diukur dengan measureText (metrik yang sama dengan auto-fit node),
 * bukan lebar tetap. Label pesan sequence boleh dibungkus (default ≤ 2 baris,
 * font turun sedikit bila perlu) dan TIDAK pernah dipotong.
 * -----------------------------------------------------------------------------
 */
import type { DiagramEdge, DiagramNode } from "@/lib/types/diagram";
import {
  CARDINALITY_CIRCLE_R,
  CARDINALITY_FOOT_REACH,
  CARDINALITY_FOOT_SPREAD,
  CARDINALITY_GAP,
  CARDINALITY_TICK,
  EDGE_LABEL_FONT,
  EDGE_LABEL_LINE_RATIO,
  EDGE_LABEL_PAD_X,
  EDGE_LABEL_PAD_Y,
  EDGE_STROKE,
  FIT_MIN_FONT,
  GRID_STEP,
  LOOP_OFFSET,
  NODE_MIN,
  ROW_GAP,
  SEQ_LABEL_MIN_WIDTH,
  SEQ_MESSAGE_FONT,
  SEQ_SELF_LOOP_H,
  SEQ_SELF_LOOP_W,
} from "./theme";
import { measureText, wrapLabel } from "./text-fit";
import { messageKind } from "./sequence";
import type { SvgPrimitive } from "./sequence-shapes";

export interface Point {
  x: number;
  y: number;
}

export type CardinalityKind = "one" | "zero-one" | "one-many" | "zero-many" | "text";

/**
 * Notasi kardinalitas umum ("1", "0..1", "1..*", "0..*", dan varian lazimnya) → simbol crow's-foot.
 * Nilai bebas lain (input manual di editor) tidak dipaksakan ke simbol yang mungkin salah arti;
 * tetap dirender sebagai teks seperti sebelumnya ("text", jaring pengaman).
 */
export function cardinalityKind(value: string): CardinalityKind {
  const v = value.replace(/\s+/g, "").toLowerCase();
  if (v === "1") return "one";
  if (v === "0..1") return "zero-one";
  if (v === "1..*" || v === "1..n" || v === "many") return "one-many";
  if (v === "0..*" || v === "0..n" || v === "*") return "zero-many";
  return "text";
}

export interface CardinalityMark {
  kind: CardinalityKind;
  text: string;
  /** Titik di tepi kotak entitas (awal garis). */
  x: number;
  y: number;
  /** Vektor satuan sepanjang garis, menjauhi entitas (arah simbol digambar). */
  ux: number;
  uy: number;
}

/**
 * Bentuk SVG simbol crow's-foot untuk satu kardinalitas (kind selain "text"; dipakai bersama oleh
 * Edge.tsx dan render-svg.ts, sama seperti sequenceShapes/structuralShapes). Simbol maksimum (bar
 * "satu" atau garpu "banyak") di ujung garis (along=0); simbol minimum (bar "wajib" atau lingkaran
 * "opsional") sedikit lebih jauh dari entitas (along=CARDINALITY_GAP).
 */
export function cardinalityShapes(c: CardinalityMark, color = EDGE_STROKE, strokeWidth = 2): SvgPrimitive[] {
  if (c.kind === "text") return [];
  const { x, y, ux, uy } = c;
  const nx = -uy, ny = ux;
  const shapes: SvgPrimitive[] = [];
  const stroke = { stroke: color, strokeWidth };
  const bar = (along: number) => {
    const cx = x + ux * along, cy = y + uy * along;
    shapes.push({ tag: "line", attrs: { x1: cx + nx * CARDINALITY_TICK, y1: cy + ny * CARDINALITY_TICK, x2: cx - nx * CARDINALITY_TICK, y2: cy - ny * CARDINALITY_TICK, ...stroke } });
  };
  const circle = (along: number) => {
    shapes.push({ tag: "circle", attrs: { cx: x + ux * along, cy: y + uy * along, r: CARDINALITY_CIRCLE_R, fill: "white", ...stroke } });
  };
  const foot = () => {
    const farX = x + ux * CARDINALITY_FOOT_REACH, farY = y + uy * CARDINALITY_FOOT_REACH;
    for (const side of [-1, 0, 1]) {
      shapes.push({ tag: "line", attrs: { x1: x, y1: y, x2: farX + nx * CARDINALITY_FOOT_SPREAD * side, y2: farY + ny * CARDINALITY_FOOT_SPREAD * side, ...stroke } });
    }
  };
  if (c.kind === "one") { bar(0); bar(CARDINALITY_GAP); }
  else if (c.kind === "zero-one") { bar(0); circle(CARDINALITY_GAP); }
  else if (c.kind === "one-many") { foot(); bar(CARDINALITY_GAP); }
  else { foot(); circle(CARDINALITY_GAP); }
  return shapes;
}

export interface EdgeLabelLayout {
  lines: string[];
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  /** Ukuran kotak latar label (px). */
  width: number;
  height: number;
}

export interface PlacedLabel extends EdgeLabelLayout {
  /** Pusat kotak label. */
  x: number;
  y: number;
}

export interface EdgeRoute {
  points: Point[];
  path: string;
  label: PlacedLabel | null;
  /** Panah terbuka dipakai untuk async/return/create/destroy. */
  marker: "solid" | "open";
  startMarker?: "aggregation" | "composition";
  endMarker?: "inheritance" | "none";
  cardinalities?: CardinalityMark[];
}

export const snap = (value: number) => Math.round(value / GRID_STEP) * GRID_STEP;

const MAX_PLAIN_LABEL_WIDTH = 200;
const SEQ_MAX_LINES = 3;
/** Jarak jalur cabang side-down dari sisi terluar node (tetap di dalam lane: LANE_PAD + sisa lebar). */
const SIDE_OFFSET = 16;

function boxFor(lines: string[], fontSize: number, bold: boolean): EdgeLabelLayout {
  const lineHeight = fontSize * EDGE_LABEL_LINE_RATIO;
  const textWidth = Math.max(...lines.map((line) => measureText(line, fontSize, bold)), fontSize);
  return {
    lines,
    fontSize,
    fontWeight: bold ? 700 : 600,
    lineHeight,
    width: Math.ceil(textWidth + EDGE_LABEL_PAD_X * 2),
    height: Math.ceil(lines.length * lineHeight + EDGE_LABEL_PAD_Y * 2),
  };
}

/** Label edge biasa (Ya/Tidak, relasi use case): 1 baris bila muat, maks ±200 px. */
export function layoutPlainLabel(label: string, maxWidth = MAX_PLAIN_LABEL_WIDTH): EdgeLabelLayout | null {
  const clean = label.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  // Lebar target tidak pernah lebih sempit dari kata terpanjangnya: di bawah itu wrapLabel
  // terpaksa memotong kata per huruf (tidak terbaca), bukan membungkus per kata.
  const widestWord = Math.max(...clean.split(" ").map((w) => measureText(w, EDGE_LABEL_FONT)));
  const effectiveWidth = Math.max(maxWidth, widestWord + EDGE_LABEL_PAD_X * 2);
  const lines = wrapLabel(clean, effectiveWidth - EDGE_LABEL_PAD_X * 2, EDGE_LABEL_FONT, false);
  return boxFor(lines, EDGE_LABEL_FONT, false);
}

/**
 * Label pesan sequence (bold). `span` = jarak horizontal antara dua lifeline.
 * Lebar kotak ≤ max(span − 12, SEQ_LABEL_MIN_WIDTH); kalau tetap > 2 baris,
 * font turun bertahap sampai FIT_MIN_FONT, lalu baris ke-3 dst. diizinkan.
 */
export function layoutSequenceLabel(label: string, span: number): EdgeLabelLayout | null {
  const clean = label.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const maxText = Math.max(SEQ_LABEL_MIN_WIDTH, Math.abs(span) - 12) - EDGE_LABEL_PAD_X * 2;
  for (let fs = SEQ_MESSAGE_FONT; fs >= FIT_MIN_FONT; fs -= 0.5) {
    const lines = wrapLabel(clean, maxText, fs, true);
    if (lines.length <= SEQ_MAX_LINES) return boxFor(lines, fs, true);
  }
  return boxFor(wrapLabel(clean, maxText, FIT_MIN_FONT, true), FIT_MIN_FONT, true);
}

const toPath = (points: Point[]) => points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x},${p.y}`).join(" ");

const place = (layout: EdgeLabelLayout | null, x: number, y: number): PlacedLabel | null =>
  layout ? { ...layout, x: snap(x), y: snap(y) } : null;

function exitPoint(node: DiagramNode, side: "right" | "left" | "bottom" | "top"): Point {
  const x = node.x + (node.offsetX || 0);
  const y = node.y + (node.offsetY || 0);
  const cx = x + node.width / 2;
  if (["initial", "final", "interface"].includes(node.type)) {
    const cy = y + (node.type === "interface" ? 10 : 12), r = node.type === "final" ? 12 : 10;
    return { x: cx + (side === "right" ? r : side === "left" ? -r : 0), y: cy + (side === "bottom" ? r : side === "top" ? -r : 0) };
  }
  const cy = y + node.height / 2;
  switch (side) {
    case "right": return { x: x + node.width, y: cy };
    case "left": return { x, y: cy };
    case "bottom": return { x: cx, y: y + node.height };
    default: return { x: cx, y };
  }
}

const centerX = (node: DiagramNode) => node.x + (node.offsetX || 0) + node.width / 2;
const centerY = (node: DiagramNode) => node.y + (node.offsetY || 0) + (node.type === "interface" ? 10 : node.type === "initial" || node.type === "final" ? 12 : node.height / 2);

// ---------------------------------------------------------------------------
// Prototipe cetak: rute relasi struktural yang menghindari kotak lain.
// ---------------------------------------------------------------------------

interface Rect { x: number; y: number; w: number; h: number }
const rectOf = (n: DiagramNode, pad = 0): Rect => ({ x: n.x + (n.offsetX || 0) - pad, y: n.y + (n.offsetY || 0) - pad, w: n.width + pad * 2, h: n.height + pad * 2 });
const compactNode = (n: DiagramNode) => ["initial", "final", "interface"].includes(n.type);

function segmentHits(a: Point, b: Point, r: Rect): boolean {
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x), minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
  return maxX > r.x && minX < r.x + r.w && maxY > r.y && minY < r.y + r.h;
}

function contains(outer: DiagramNode, inner: DiagramNode) {
  const o = rectOf(outer), i = rectOf(inner);
  return outer.id !== inner.id && i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w && i.y + i.h <= o.y + o.h;
}

/** Titik pada sisi node; `along` = koordinat sepanjang sisi (diabaikan untuk node kecil). */
function sidePoint(node: DiagramNode, side: "right" | "left" | "bottom" | "top", along?: number): Point {
  const base = exitPoint(node, side);
  if (along === undefined || compactNode(node)) return base;
  return side === "left" || side === "right" ? { x: base.x, y: along } : { x: along, y: base.y };
}

/** Ruas garis lain yang sudah digambar: menimpa searah (berimpit) sangat dihindari, menyilang sedikit dihindari. */
function overlapPenalty(route: Point[], occupied: Point[][]): number {
  let penalty = 0;
  for (let i = 1; i < route.length; i += 1) {
    const a = route[i - 1], b = route[i];
    for (const other of occupied) {
      for (let j = 1; j < other.length; j += 1) {
        const c = other[j - 1], d = other[j];
        const abV = a.x === b.x, cdV = c.x === d.x;
        if (abV && cdV && Math.abs(a.x - c.x) < 8) {
          const lo = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)), hi = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
          if (hi - lo > 4) penalty += 5_000;
        } else if (!abV && !cdV && Math.abs(a.y - c.y) < 8) {
          const lo = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)), hi = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
          if (hi - lo > 4) penalty += 5_000;
        } else if (abV !== cdV) {
          const [v1, v2, h1, h2] = abV ? [a, b, c, d] : [c, d, a, b];
          if (v1.x > Math.min(h1.x, h2.x) && v1.x < Math.max(h1.x, h2.x) && h1.y > Math.min(v1.y, v2.y) && h1.y < Math.max(v1.y, v2.y)) penalty += 60;
        }
      }
    }
  }
  return penalty;
}

export function bestStructuralRoute(from: DiagramNode, to: DiagramNode, nodes: DiagramNode[], occupied: Point[][] = [], labelSize: { w: number; h: number } | null = null): Point[] {
  const obstacles = nodes
    .filter((n) => n.id !== from.id && n.id !== to.id && !["lifeline", "activation", "fragment"].includes(n.type) && !contains(n, from) && !contains(n, to))
    .map((n) => rectOf(n, 6));
  const fr = rectOf(from), tr = rectOf(to);
  const candidates: Point[][] = [];
  const fcx = centerX(from), fcy = centerY(from), tcx = centerX(to), tcy = centerY(to);
  const right = tcx >= fcx, down = tcy >= fcy;
  // Garis lurus bila rentang saling tumpang tindih.
  const ox1 = Math.max(fr.x, tr.x) + 16, ox2 = Math.min(fr.x + fr.w, tr.x + tr.w) - 16;
  if (ox2 >= ox1 && !compactNode(from) && !compactNode(to)) {
    for (const f of [0.5, 0.25, 0.75]) {
      const x = ox1 + (ox2 - ox1) * f;
      candidates.push([sidePoint(from, down ? "bottom" : "top", x), sidePoint(to, down ? "top" : "bottom", x)]);
    }
  }
  const oy1 = Math.max(fr.y, tr.y) + 16, oy2 = Math.min(fr.y + fr.h, tr.y + tr.h) - 16;
  if (oy2 >= oy1 && !compactNode(from) && !compactNode(to)) {
    for (const f of [0.5, 0.25, 0.75]) {
      const y = oy1 + (oy2 - oy1) * f;
      candidates.push([sidePoint(from, right ? "right" : "left", y), sidePoint(to, right ? "left" : "right", y)]);
    }
  }
  // Z horizontal dan vertikal dengan beberapa posisi belokan dan titik sambung tersebar di sisi kotak
  // (beberapa garis ke satu sisi tidak menumpuk di titik tengah yang sama).
  const at = (node: DiagramNode, side: "right" | "left" | "bottom" | "top", f: number) => {
    if (compactNode(node)) return exitPoint(node, side);
    const r = rectOf(node);
    return side === "left" || side === "right" ? sidePoint(node, side, snap(r.y + r.h * f)) : sidePoint(node, side, snap(r.x + r.w * f));
  };
  const spread = [0.5, 0.3, 0.7, 0.18, 0.82];
  for (const fa of spread) for (const fb of spread) {
    for (const f of [0.5, 0.3, 0.7]) {
      const a = at(from, right ? "right" : "left", fa), b = at(to, right ? "left" : "right", fb);
      const mx = snap(a.x + (b.x - a.x) * f);
      candidates.push([a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]);
      const c = at(from, down ? "bottom" : "top", fa), d = at(to, down ? "top" : "bottom", fb);
      const my = snap(c.y + (d.y - c.y) * f);
      candidates.push([c, { x: c.x, y: my }, { x: d.x, y: my }, d]);
    }
    // Bentuk L.
    const a = at(from, right ? "right" : "left", fa), b = at(to, down ? "top" : "bottom", fb);
    candidates.push([a, { x: b.x, y: a.y }, b]);
    const c = at(from, down ? "bottom" : "top", fa), d = at(to, right ? "left" : "right", fb);
    candidates.push([c, { x: c.x, y: d.y }, d]);
  }
  // Memutar lewat luar (atas/bawah/kiri/kanan semua kotak di antaranya) bila jalur dalam tertutup.
  {
    const all = obstacles.concat([fr, tr]);
    const minX = Math.min(...all.map((r) => r.x)) - 24, maxX = Math.max(...all.map((r) => r.x + r.w)) + 24;
    const minY = Math.min(...all.map((r) => r.y)) - 24, maxY = Math.max(...all.map((r) => r.y + r.h)) + 24;
    for (const fa of [0.5, 0.3, 0.7]) for (const fb of [0.5, 0.3, 0.7]) {
      for (const [sa, sb, k] of [["top", "top", minY], ["bottom", "bottom", maxY]] as const) {
        const a = at(from, sa, fa), b = at(to, sb, fb);
        candidates.push([a, { x: a.x, y: snap(k) }, { x: b.x, y: snap(k) }, b]);
      }
      for (const [sa, sb, k] of [["left", "left", minX], ["right", "right", maxX]] as const) {
        const a = at(from, sa, fa), b = at(to, sb, fb);
        candidates.push([a, { x: snap(k), y: a.y }, { x: snap(k), y: b.y }, b]);
      }
    }
  }
  // Patahan Z yang selisihnya < 8 px diluruskan (tidak ada "tangga" kecil di tengah garis).
  for (let i = 0; i < candidates.length; i += 1) {
    const r = candidates[i];
    if (r.length !== 4) continue;
    const [p0, , , p3] = r;
    if (r[1].y === p0.y && r[2].y === p3.y && Math.abs(p0.y - p3.y) < 8) candidates[i] = [p0, { x: p3.x, y: p0.y }];
    else if (r[1].x === p0.x && r[2].x === p3.x && Math.abs(p0.x - p3.x) < 8) candidates[i] = [p0, { x: p0.x, y: p3.y }];
  }
  let best = candidates[0], bestScore = Infinity;
  for (const route of candidates) {
    // Rute tidak boleh menembus kotak asal/tujuan.
    let hits = 0;
    for (let i = 1; i < route.length; i += 1) {
      for (const r of obstacles) if (segmentHits(route[i - 1], route[i], r)) hits += 1;
      // Ruas tengah tidak boleh kembali menembus kotak asal/tujuan.
      const shrink = (r: Rect): Rect => ({ x: r.x + 2, y: r.y + 2, w: r.w - 4, h: r.h - 4 });
      if (i > 1 && segmentHits(route[i - 1], route[i], shrink(fr))) hits += 1;
      if (i < route.length - 1 && segmentHits(route[i - 1], route[i], shrink(tr))) hits += 1;
    }
    const length = route.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - route[i].x) + Math.abs(p.y - route[i].y), 0);
    let score = hits * 10_000 + length + (route.length - 2) * 40 + overlapPenalty(route, occupied);
    // Ruas pertama/terakhir terlalu pendek → patahan kecil dan panah tidak terbaca.
    if (route.length > 2) {
      const seg = (i: number) => Math.abs(route[i].x - route[i - 1].x) + Math.abs(route[i].y - route[i - 1].y);
      if (seg(1) < 10) score += 5_000;
      if (seg(route.length - 1) < 18) score += 5_000;
    }
    // Rute berlabel harus punya ruang kosong untuk labelnya (label tidak boleh menimpa kotak).
    if (labelSize && score < bestScore) {
      const boxes = nodes.filter((n) => !["lifeline", "activation", "fragment"].includes(n.type) && !nodes.some((c) => c.parentId === n.id)).map((n) => rectOf(n, 4));
      const free = (b: Rect) => !boxes.some((r) => b.x < r.x + r.w && r.x < b.x + b.w && b.y < r.y + r.h && r.y < b.y + b.h);
      const { w, h } = labelSize;
      let ok = false;
      for (let i = 1; i < route.length && !ok; i += 1) {
        const p = route[i - 1], q = route[i];
        for (const t of [0.5, 0.3, 0.7, 0.15, 0.85]) {
          const mx = p.x + (q.x - p.x) * t, my = p.y + (q.y - p.y) * t;
          const spots: Rect[] = p.x === q.x
            ? [{ x: mx + 6, y: my - h / 2, w, h }, { x: mx - 6 - w, y: my - h / 2, w, h }]
            : [{ x: mx - w / 2, y: my - h - 4, w, h }, { x: mx - w / 2, y: my + 4, w, h }];
          if (spots.some(free)) { ok = true; break; }
        }
      }
      if (!ok) score += 3_000;
    }
    // Lingkaran kecil (interface/awal/akhir) punya nama di bawahnya: jangan masuk/keluar lewat bawah.
    if (compactNode(to) && Math.abs(route[route.length - 1].y - exitPoint(to, "bottom").y) < 1 && Math.abs(route[route.length - 1].x - exitPoint(to, "bottom").x) < 1) score += 3_000;
    if (compactNode(from) && Math.abs(route[0].y - exitPoint(from, "bottom").y) < 1 && Math.abs(route[0].x - exitPoint(from, "bottom").x) < 1) score += 3_000;
    if (score < bestScore) { best = route; bestScore = score; }
  }
  return best;
}

/** Rute ke/dari konektor halaman (lingkaran berhuruf): garis lurus bila sejajar, selain itu bentuk L. */
export function connectorRoute(from: DiagramNode, to: DiagramNode): Point[] {
  const fr = rectOf(from), tr = rectOf(to);
  const ox1 = Math.max(fr.x, tr.x), ox2 = Math.min(fr.x + fr.w, tr.x + tr.w);
  if (ox2 - ox1 >= 8) {
    const x = snap((ox1 + ox2) / 2);
    return centerY(to) > centerY(from)
      ? [{ x, y: fr.y + fr.h }, { x, y: tr.y }]
      : [{ x, y: fr.y }, { x, y: tr.y + tr.h }];
  }
  const oy1 = Math.max(fr.y, tr.y), oy2 = Math.min(fr.y + fr.h, tr.y + tr.h);
  if (oy2 - oy1 >= 8) {
    const y = snap((oy1 + oy2) / 2);
    return centerX(to) > centerX(from)
      ? [{ x: fr.x + fr.w, y }, { x: tr.x, y }]
      : [{ x: fr.x, y }, { x: tr.x + tr.w, y }];
  }
  const a = exitPoint(from, centerY(to) > centerY(from) ? "bottom" : "top");
  const b = exitPoint(to, centerX(to) > centerX(from) ? "left" : "right");
  return [a, { x: a.x, y: b.y }, b];
}

/** Hitung jalur garis + posisi label untuk satu edge. */
export function routeEdge(edge: DiagramEdge, from: DiagramNode, to: DiagramNode, nodes: DiagramNode[] = [], occupied: Point[][] = []): EdgeRoute {
  const kind = messageKind(edge);
  const marker = kind === "async" || kind === "return" || kind === "create"
    ? "open" as const
    : "solid" as const;
  // Pesan sequence: garis horizontal antar lifeline, label di atas garis.
  if (from.type === "lifeline" && to.type === "lifeline" && typeof edge.y === "number") {
    const y = edge.y;
    const dir = centerX(to) >= centerX(from) ? 1 : -1;
    const anchor = (node: DiagramNode, side: number, at: number) => {
      const bars = nodes.filter((n) => n.type === "activation" && n.attachTo?.[0] === node.id && at >= n.y + (n.offsetY ?? 0) && at <= n.y + (n.offsetY ?? 0) + n.height).sort((a, b) => (b.depth ?? 0) - (a.depth ?? 0));
      const bar = bars[0];
      return bar ? bar.x + (bar.offsetX ?? 0) + (side > 0 ? bar.width : 0) : centerX(node);
    };
    const fx = anchor(from, dir, y);
    const tx = kind === "create" ? to.x + (to.offsetX ?? 0) + (dir > 0 ? 0 : to.width) : anchor(to, -dir, y);
    if (from.id === to.id) {
      const sideX = fx + SEQ_SELF_LOOP_W;
      const points = [{ x: fx, y }, { x: sideX, y }, { x: sideX, y: y + SEQ_SELF_LOOP_H }, { x: anchor(to, 1, y + SEQ_SELF_LOOP_H), y: y + SEQ_SELF_LOOP_H }];
      const layout = edge.label ? layoutSequenceLabel(edge.label, SEQ_SELF_LOOP_W) : null;
      return {
        points,
        path: toPath(points),
        marker,
        label: layout ? { ...layout, x: fx + layout.width / 2 + 5, y: y - 3 - layout.height / 2 } : null,
      };
    }
    const points = [{ x: fx, y }, { x: tx, y }];
    const layout = edge.label ? layoutSequenceLabel(edge.label, tx - fx) : null;
    return {
      points,
      path: toPath(points),
      marker,
      // Tidak di-snap vertikal: kotak harus tepat 3 px di atas garis agar tidak menyentuh pesan sebelumnya.
      label: layout ? { ...layout, x: snap((fx + tx) / 2), y: y - 3 - layout.height / 2 } : null,
    };
  }

  const plain = edge.label ? layoutPlainLabel(edge.label) : null;

  if (from.type === "connector" || to.type === "connector") {
    const points = connectorRoute(from, to);
    const [p0, p1] = points;
    const horizontal = p0.y === p1.y;
    const w = plain?.width ?? 0, h = plain?.height ?? 0;
    return {
      points,
      path: toPath(points),
      marker: "solid",
      label: place(plain, horizontal ? (p0.x + p1.x) / 2 : p0.x + 6 + w / 2, horizontal ? p0.y - 3 - h / 2 : p0.y + 4 + h / 2),
    };
  }
  if (edge.relation) {
    let points: Point[];
    if (from.id === to.id) {
      const x = from.x + from.width + (from.offsetX ?? 0), y = centerY(from);
      const bottom = y + Math.min(32, from.height / 2 - 4);
      points = [{ x, y: y - 12 }, { x: x + 44, y: y - 12 }, { x: x + 44, y: bottom }, { x, y: bottom }];
    } else {
      points = bestStructuralRoute(from, to, nodes, occupied, plain ? { w: Math.min(plain.width, layoutPlainLabel(edge.label ?? "", 90)?.width ?? plain.width), h: plain.height } : null);
    }
    const a = points[0], b = points[points.length - 1];
    let labelStart = points[0], labelEnd = points[1];
    for (let i = 1; i < points.length; i += 1) {
      if (Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y) > Math.hypot(labelEnd.x - labelStart.x, labelEnd.y - labelStart.y)) { labelStart = points[i - 1]; labelEnd = points[i]; }
    }
    if (from.id === to.id) { labelStart = points[1]; labelEnd = points[2]; }
    const verticalLabel = labelStart.x === labelEnd.x;
    const cardinality = (value: string | undefined, start: boolean): CardinalityMark[] => {
      if (!value) return [];
      const p = start ? a : b, next = start ? points[1] : points[points.length - 2];
      const length = Math.hypot(next.x - p.x, next.y - p.y) || 1;
      return [{ kind: cardinalityKind(value), text: value, x: p.x, y: p.y, ux: (next.x - p.x) / length, uy: (next.y - p.y) / length }];
    };
    return {
      points, path: toPath(points),
      label: place(plain, (labelStart.x + labelEnd.x) / 2 + (verticalLabel ? (plain?.width ?? 0) / 2 + 6 : 0), (labelStart.y + labelEnd.y) / 2 - (!verticalLabel ? (plain?.height ?? 0) / 2 + 4 : 0)),
      marker: ["dependency", "realization"].includes(edge.relation) ? "open" : "solid",
      endMarker: ["inheritance", "realization"].includes(edge.relation) ? "inheritance" : ["association", "aggregation", "composition", "communication"].includes(edge.relation) ? "none" : undefined,
      startMarker: edge.relation === "aggregation" || edge.relation === "composition" ? edge.relation : undefined,
      cardinalities: [...cardinality(edge.fromCardinality, true), ...cardinality(edge.toCardinality, false)],
    };
  }

  // Use case: garis lurus antar pusat.
  if (["actor", "usecase"].includes(from.type) || ["actor", "usecase"].includes(to.type)) {
    // Prototipe cetak: aktor → ujung oval di sisi aktor (oval satu kolom sama lebar → ujungnya segaris),
    // sehingga garis ke oval atas/bawah lewat di luar oval lain, tidak menembusnya.
    const actor = from.type === "actor" ? from : to.type === "actor" ? to : null;
    const uc = actor === from ? to : from;
    if (actor && uc.type === "usecase") {
      const actorLeft = centerX(actor) < centerX(uc);
      const ax = snap(centerX(actor) + (actorLeft ? 22 : -22));
      const ay = snap(actor.y + (actor.offsetY || 0) + 30);
      const ux = snap(actorLeft ? uc.x + (uc.offsetX || 0) : uc.x + (uc.offsetX || 0) + uc.width);
      const uy = snap(centerY(uc));
      const points = actor === from ? [{ x: ax, y: ay }, { x: ux, y: uy }] : [{ x: ux, y: uy }, { x: ax, y: ay }];
      // Asosiasi aktor–use case tanpa mata panah (notasi UML).
      return { points, path: toPath(points), marker: "solid", endMarker: "none", label: place(plain, (ax + ux) / 2, (ay + uy) / 2) };
    }
    const points = [{ x: snap(centerX(from)), y: snap(centerY(from)) }, { x: snap(centerX(to)), y: snap(centerY(to)) }];
    return {
      points,
      path: toPath(points),
      marker: "solid",
      label: place(plain, (points[0].x + points[1].x) / 2, (points[0].y + points[1].y) / 2),
    };
  }

  const fromBottom = exitPoint(from, "bottom");
  const toTop = exitPoint(to, "top");
  const fromRight = exitPoint(from, "right");
  const fromLeft = exitPoint(from, "left");
  const toLeft = exitPoint(to, "left");
  const toRight = exitPoint(to, "right");
  const x1 = snap(fromBottom.x);
  const y1 = snap(fromBottom.y);
  const x2 = snap(toTop.x);
  const y2 = snap(toTop.y);
  const toX = to.x + (to.offsetX || 0);
  const fromX = from.x + (from.offsetX || 0);
  const upwardOrLoop = y2 <= y1 + 24;
  const horizontalDelta = centerX(to) - centerX(from);
  // Route samping (Ya/Tidak). Target di samping → keluar sudut, belok, masuk atas/sisi target.
  // Target di BAWAH pada kolom yang sama (cabang ditumpuk dalam satu lane) → "side-down":
  // keluar sudut, turun di luar kedua node, masuk dari sisi target. Jalur lurus ke bawah
  // akan menembus node cabang lain yang ditumpuk di antaranya.
  let dir = edge.direction;
  let sideDown = false;
  if (!upwardOrLoop && (dir === "right" || dir === "left")) {
    if (Math.abs(horizontalDelta) < from.width / 2 + 24) {
      // Cukup ruang untuk node lain di antara asal & target → hindari dengan jalur samping.
      sideDown = y2 - y1 > ROW_GAP + NODE_MIN.rect.height;
      if (!sideDown) dir = undefined;
    } else dir = horizontalDelta > 0 ? "right" : "left";
  }

  let points: Point[];
  let label: PlacedLabel | null = null;
  const w = plain?.width ?? 0;
  const h = plain?.height ?? 0;

  if (sideDown && (dir === "right" || dir === "left")) {
    const right = dir === "right";
    const start = right ? fromRight : fromLeft;
    const end = right ? toRight : toLeft;
    const sx = snap(start.x);
    const sy = snap(start.y);
    const ey = snap(end.y);
    const outer = right ? Math.max(start.x, end.x) : Math.min(start.x, end.x);
    const sideX = snap(right ? outer + SIDE_OFFSET : outer - SIDE_OFFSET);
    points = [{ x: sx, y: sy }, { x: sideX, y: sy }, { x: sideX, y: ey }, { x: snap(end.x), y: ey }];
    label = place(plain, right ? sx + 4 + w / 2 : sx - 4 - w / 2, sy - 3 - h / 2);
  } else if ((dir === "right" || dir === "left") && !upwardOrLoop) {
    const right = dir === "right";
    const start = right ? fromRight : fromLeft;
    const sx = snap(start.x);
    const sy = snap(start.y);
    // Prototipe cetak: bila pusat target sudah di luar sudut asal, cabang berbentuk L (keluar samping, turun
    // tepat ke atas target). Dulu belokan tetap 40 px bisa jatuh DI DALAM kotak target sehingga panah hilang
    // dan muncul potongan garis kecil di sisi kotak.
    const tcx = snap(centerX(to));
    if (right ? tcx > sx + 20 : tcx < sx - 20) {
      points = [{ x: sx, y: sy }, { x: tcx, y: sy }, { x: tcx, y: snap(toTop.y) }];
    } else {
      const end = right ? toLeft : toRight;
      const ex = snap(end.x);
      const ey = snap(end.y);
      const reach = Math.max(40, Math.min(96, Math.abs(ex - sx) / 2));
      const bendX = snap(right ? Math.max(sx + reach, toX + to.width + SIDE_OFFSET) : Math.min(sx - reach, toX - SIDE_OFFSET));
      points = [{ x: sx, y: sy }, { x: bendX, y: sy }, { x: bendX, y: ey }, { x: snap(right ? toRight.x : toLeft.x), y: ey }];
    }
    // Label tepat di luar sudut node asal, di atas garis keluar.
    label = place(plain, right ? sx + 4 + w / 2 : sx - 4 - w / 2, sy - 3 - h / 2);
  } else if (upwardOrLoop) {
    // Loop balik: keluar dari SISI node asal, lewat luar SEMUA node di antara asal dan target, masuk dari sisi
    // target. Prototipe cetak: sisi kiri/kanan dipilih yang tidak menabrak kotak lain (dulu hanya melihat dua node,
    // sehingga garis balik bisa menembus belah ketupat di antaranya).
    const top = Math.min(to.y + (to.offsetY || 0), from.y + (from.offsetY || 0));
    const bottom = Math.max(to.y + (to.offsetY || 0) + to.height, from.y + (from.offsetY || 0) + from.height);
    const between = nodes.filter((n) => n.id !== from.id && n.id !== to.id && n.y + (n.offsetY || 0) < bottom && n.y + (n.offsetY || 0) + n.height > top);
    const others = nodes.filter((n) => n.id !== from.id && n.id !== to.id).map((n) => rectOf(n, 4));
    const candidate = (goLeft: boolean) => {
      const xs = [fromX, toX, ...between.map((n) => n.x + (n.offsetX || 0))];
      const xe = [fromX + from.width, toX + to.width, ...between.map((n) => n.x + (n.offsetX || 0) + n.width)];
      const routeX = snap(goLeft ? Math.min(...xs) - LOOP_OFFSET : Math.max(...xe) + LOOP_OFFSET);
      const start = goLeft ? fromLeft : fromRight;
      const entry = goLeft ? toLeft : toRight;
      const pts = [{ x: snap(start.x), y: snap(start.y) }, { x: routeX, y: snap(start.y) }, { x: routeX, y: snap(entry.y) }, { x: snap(entry.x), y: snap(entry.y) }];
      let hits = 0;
      for (let i = 1; i < pts.length; i += 1) for (const r of others) if (segmentHits(pts[i - 1], pts[i], r)) hits += 1;
      const length = pts.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y), 0);
      return { pts, goLeft, score: hits * 10_000 + length };
    };
    const preferLeft = horizontalDelta < 0 || (horizontalDelta === 0 && edge.direction === "left");
    const a = candidate(preferLeft), b = candidate(!preferLeft);
    const chosen = b.score < a.score ? b : a;
    points = chosen.pts;
    const [sx, sy] = [points[0].x, points[0].y];
    // Label di atas garis keluar, di sisi luar node asal.
    label = place(plain, chosen.goLeft ? sx - 4 - w / 2 : sx + 4 + w / 2, sy - 3 - h / 2);
  } else if (Math.abs(x1 - x2) <= 8) {
    points = [{ x: x1, y: y1 }, { x: x1, y: y2 }];
    // Label (Ya/Tidak) dekat node asal & di samping garis, tidak menutupi garis.
    // Prototipe cetak: dari belah ketupat, label ditaruh di samping ujung bawah (di luar sisi miring),
    // bukan di celah antarbaris yang lebih pendek dari tinggi label.
    label = from.type === "decision"
      ? (() => {
          // Tepat di samping garis, di celah bawah ujung belah ketupat (celah ini diberi ruang ekstra saat layout).
          const left = edge.direction === "left" || /^(tidak|no)$/i.test(edge.label ?? "");
          return place(plain, left ? x1 - 6 - w / 2 : x1 + 6 + w / 2, y1 + 4 + h / 2);
        })()
      : place(plain, x1 + 6 + w / 2, y1 + 4 + h / 2);
  } else {
    // Prototipe cetak: target di kolom/lane lain → bentuk L (keluar samping, turun ke atas target) supaya
    // ruas terakhir cukup panjang untuk panah. Z lama membagi celah antarbaris (±28 px) jadi dua patahan pendek.
    const tcx = snap(centerX(to));
    const sideOut = tcx > fromX + from.width + 12 ? fromRight : tcx < fromX - 12 ? fromLeft : null;
    if (sideOut && toTop.y - sideOut.y >= 30) {
      const sx = snap(sideOut.x), sy = snap(sideOut.y);
      points = [{ x: sx, y: sy }, { x: tcx, y: sy }, { x: tcx, y: snap(toTop.y) }];
      label = place(plain, sx + (tcx > sx ? 4 + w / 2 : -4 - w / 2), sy - 3 - h / 2);
    } else {
      const midY = snap(y1 + (y2 - y1) / 2);
      points = [{ x: x1, y: y1 }, { x: x1, y: midY }, { x: x2, y: midY }, { x: x2, y: y2 }];
      const side = x2 > x1 ? 1 : -1;
      label = place(plain, x1 + side * (6 + w / 2), y1 + 4 + h / 2);
    }
  }

  // Prototipe cetak: bila rute menembus kotak lain, pilih rute alternatif yang bersih.
  const others = nodes.filter((n) => n.id !== from.id && n.id !== to.id && !["lifeline", "activation", "fragment"].includes(n.type)).map((n) => rectOf(n, 6));
  const hitsOf = (pts: Point[]) => {
    let hits = 0;
    for (let i = 1; i < pts.length; i += 1) for (const r of others) if (segmentHits(pts[i - 1], pts[i], r)) hits += 1;
    return hits;
  };
  if (others.length && (hitsOf(points) > 0 || overlapPenalty(points, occupied) >= 5_000)) {
    const fromTop = from.y + (from.offsetY || 0), toTopY = to.y + (to.offsetY || 0);
    const band = nodes.filter((n) => n.y + (n.offsetY || 0) < Math.max(fromTop + from.height, toTopY + to.height) && n.y + (n.offsetY || 0) + n.height > Math.min(fromTop, toTopY));
    const minX = Math.min(...band.map((n) => n.x + (n.offsetX || 0))) - LOOP_OFFSET;
    const maxX = Math.max(...band.map((n) => n.x + (n.offsetX || 0) + n.width)) + LOOP_OFFSET;
    const tcx = snap(centerX(to));
    const below = toTop.y > fromBottom.y;
    const candidates: Point[][] = [points];
    // Masuk dari sisi target yang menghadap asal, lewat celah tepat di samping target.
    if (below) {
      const targetLeftOfSource = centerX(to) < centerX(from);
      const s = targetLeftOfSource ? fromLeft : fromRight;
      const gx = snap(targetLeftOfSource ? toX + to.width + 22 : toX - 22);
      const entry = targetLeftOfSource ? toRight : toLeft;
      if (targetLeftOfSource ? gx < s.x - 10 : gx > s.x + 10) {
        candidates.push([{ x: snap(s.x), y: snap(s.y) }, { x: gx, y: snap(s.y) }, { x: gx, y: snap(entry.y) }, { x: snap(entry.x), y: snap(entry.y) }]);
      }
    }
    for (const s of [fromLeft, fromRight]) {
      const sx = snap(s.x), sy = snap(s.y);
      if (below) candidates.push([{ x: sx, y: sy }, { x: tcx, y: sy }, { x: tcx, y: snap(toTop.y) }]);
      for (const rx of [snap(minX), snap(maxX)]) {
        const entry = rx < centerX(to) ? toLeft : toRight;
        candidates.push([{ x: sx, y: sy }, { x: rx, y: sy }, { x: rx, y: snap(entry.y) }, { x: snap(entry.x), y: snap(entry.y) }]);
        if (below) candidates.push([{ x: sx, y: sy }, { x: rx, y: sy }, { x: rx, y: snap(toTop.y - 18) }, { x: tcx, y: snap(toTop.y - 18) }, { x: tcx, y: snap(toTop.y) }]);
      }
    }
    if (below) {
      for (const f of [0.25, 0.5, 0.75]) {
        const my = snap(fromBottom.y + (toTop.y - fromBottom.y) * f);
        candidates.push([{ x: x1, y: y1 }, { x: x1, y: my }, { x: x2, y: my }, { x: x2, y: y2 }]);
      }
    }
    let best = points, bestScore = Infinity;
    for (const pts of candidates) {
      const length = pts.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y), 0);
      const score = hitsOf(pts) * 10_000 + length + (pts.length - 2) * 40 + overlapPenalty(pts, occupied);
      if (score < bestScore) { best = pts; bestScore = score; }
    }
    if (best !== points) {
      points = best;
      const [p0, p1] = points;
      const horizontal = p0.y === p1.y;
      label = place(plain, horizontal ? p0.x + (p1.x > p0.x ? 4 + w / 2 : -4 - w / 2) : p0.x + 6 + w / 2, horizontal ? p0.y - 3 - h / 2 : p0.y + 4 + h / 2);
    }
  }

  return { points, path: toPath(points), label, marker: "solid" };
}
