/**
 * Prototipe cetak: penempatan label & kardinalitas tanpa saling menimpa, dan audit kerapian diagram.
 *
 * Aturan:
 *  - Label garis (Ya/Tidak, nama relasi) dan kardinalitas tidak boleh menimpa kotak/bentuk mana pun,
 *    tidak boleh menimpa label lain, dan sebisa mungkin tidak menutupi garis lain.
 *  - Kandidat posisi dicoba berurutan (dekat titik asal/ujung, kedua sisi garis); dipilih skor terendah.
 *  - Audit menghitung semua pelanggaran kerapian supaya tiap contoh bisa dibuktikan bersih.
 */
import type { DiagramEdge, DiagramNode } from "@/lib/types/diagram";
import type { CardinalityMark, EdgeLabelLayout, EdgeRoute, PlacedLabel, Point } from "./edge-route";
import { layoutPlainLabel } from "./edge-route";
import { measureText } from "./text-fit";
import { CARDINALITY_SPAN, CARDINALITY_SPREAD } from "./theme";

export interface Box { x: number; y: number; w: number; h: number }
export type PlacedCard = CardinalityMark;
export interface SceneEdge { edge: DiagramEdge; route: EdgeRoute; from: DiagramNode; to: DiagramNode }

const CARD_FONT = 20;
/** Kotak tabrakan kardinalitas: teks (lebar sesuai isi) atau jejak simbol crow's-foot sepanjang garis. */
export const cardBox = (c: PlacedCard): Box => {
  if (c.kind === "text") {
    const w = measureText(c.text, CARD_FONT) + 8;
    // Teks kardinalitas memakai baseline biasa: y = garis dasar.
    return { x: c.x - w / 2, y: c.y - CARD_FONT, w, h: CARD_FONT + 6 };
  }
  const farX = c.x + c.ux * CARDINALITY_SPAN, farY = c.y + c.uy * CARDINALITY_SPAN;
  if (Math.abs(c.ux) >= Math.abs(c.uy)) {
    return { x: Math.min(c.x, farX), y: c.y - CARDINALITY_SPREAD / 2, w: CARDINALITY_SPAN, h: CARDINALITY_SPREAD };
  }
  return { x: c.x - CARDINALITY_SPREAD / 2, y: Math.min(c.y, farY), w: CARDINALITY_SPREAD, h: CARDINALITY_SPAN };
};
export const labelBox = (l: PlacedLabel): Box => ({ x: l.x - l.width / 2, y: l.y - l.height / 2, w: l.width, h: l.height });

const boxesOverlap = (a: Box, b: Box, pad = 0) =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

const nodeBox = (n: DiagramNode): Box => ({ x: n.x + (n.offsetX || 0), y: n.y + (n.offsetY || 0), w: n.width, h: n.height });

/** Apakah kotak `b` menimpa BENTUK node (belah ketupat/oval dihitung dari bentuknya, bukan kotak luarnya). */
export function boxHitsNode(b: Box, n: DiagramNode, pad = 3): boolean {
  const r = nodeBox(n);
  if (!boxesOverlap(b, r, pad)) return false;
  if (["lifeline", "fragment", "activation"].includes(n.type)) return false;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, a = r.w / 2 + pad, bb = r.h / 2 + pad;
  const curved = n.type === "decision" ? "diamond" : ["start", "end", "usecase", "connector"].includes(n.type) ? "ellipse" : null;
  if (!curved) return true;
  const inside = (x: number, y: number) => {
    const dx = Math.abs(x - cx) / a, dy = Math.abs(y - cy) / bb;
    return curved === "diamond" ? dx + dy <= 1 : dx * dx + dy * dy <= 1;
  };
  const pts: [number, number][] = [];
  for (const fx of [0, 0.25, 0.5, 0.75, 1]) for (const fy of [0, 0.5, 1]) pts.push([b.x + b.w * fx, b.y + b.h * fy]);
  if (pts.some(([x, y]) => inside(x, y))) return true;
  // Pusat bentuk di dalam kotak label.
  return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h;
}

function segmentHitsBox(p: Point, q: Point, b: Box, pad = 0): boolean {
  const minX = Math.min(p.x, q.x), maxX = Math.max(p.x, q.x), minY = Math.min(p.y, q.y), maxY = Math.max(p.y, q.y);
  if (p.x === q.x || p.y === q.y) return maxX >= b.x - pad && minX <= b.x + b.w + pad && maxY >= b.y - pad && minY <= b.y + b.h + pad;
  // Garis miring (use case): sampel titik.
  for (let t = 0; t <= 1; t += 0.05) {
    const x = p.x + (q.x - p.x) * t, y = p.y + (q.y - p.y) * t;
    if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) return true;
  }
  return false;
}

function segments(points: Point[]): [Point, Point][] {
  const out: [Point, Point][] = [];
  for (let i = 1; i < points.length; i += 1) out.push([points[i - 1], points[i]]);
  return out;
}

/** Kotak mata panah / belah ketupat di ujung garis: label dan kardinalitas tidak boleh menimpanya. */
export function markerBoxes(scene: SceneEdge[]): { box: Box; edgeId: string }[] {
  const out: { box: Box; edgeId: string }[] = [];
  for (const s of scene) {
    const pts = s.route.points;
    if (pts.length < 2 || s.from.type === "lifeline") continue;
    const box = (p: Point, q: Point, size: number): Box => {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const cx = p.x + ((q.x - p.x) / len) * (size / 2), cy = p.y + ((q.y - p.y) / len) * (size / 2);
      return { x: cx - size / 2 - 2, y: cy - size / 2 - 2, w: size + 4, h: size + 4 };
    };
    if (s.route.startMarker) out.push({ box: box(pts[0], pts[1], 16), edgeId: s.edge.id });
    if (s.route.endMarker !== "none") out.push({ box: box(pts[pts.length - 1], pts[pts.length - 2], 14), edgeId: s.edge.id });
  }
  return out;
}

/**
 * Tempatkan ulang label & kardinalitas semua garis (bukan sequence) tanpa menimpa.
 * Label sequence tidak dipindah: posisinya bagian dari notasi (di atas garis pesan).
 */
export function placeAnnotations(scene: SceneEdge[], nodes: DiagramNode[]): void {
  const blockers = nodes.filter((n) => !["lifeline", "fragment", "activation"].includes(n.type));
  const allSegments = scene.map((s) => ({ edge: s.edge.id, segs: segments(s.route.points) }));
  const markers = markerBoxes(scene);
  /** Skor tetap (tanpa label lain): menimpa bentuk, menutup garis lain, menutup garis sendiri.
   *  `skipNodeId`: entitas tempat simbol kardinalitas menempel (sengaja bersentuhan, bukan tabrakan). */
  const baseScore = (b: Box, own: string, ownSegs: [Point, Point][], skipNodeId?: string) => {
    let s = 0;
    for (const n of blockers) { if (n.id === skipNodeId) continue; if (boxHitsNode(b, n)) s += 10_000; }
    for (const m of markers) { if (m.edgeId === own) continue; if (boxesOverlap(b, m.box, 1)) s += 10_000; }
    for (const other of allSegments) {
      if (other.edge === own) continue;
      for (const [p, q] of other.segs) if (segmentHitsBox(p, q, b, 1)) s += 600;
    }
    for (const [p, q] of ownSegs) if (segmentHitsBox(p, q, b, -2)) s += 300;
    return s;
  };

  interface Item { cands: { box: Box; base: number; apply: () => void }[] }
  const items: Item[] = [];

  // Kardinalitas (terikat ke ujung garis).
  for (const s of scene) {
    const route = s.route;
    if (!route.cardinalities?.length || route.points.length < 2) continue;
    const pts = route.points;
    const own = segments(pts);
    const result = route.cardinalities.map((c) => ({ ...c }));
    route.cardinalities.forEach((c, idx) => {
      // Kardinalitas pertama milik ujung asal bila edge punya fromCardinality.
      const atStart = idx === 0 && Boolean(s.edge.fromCardinality);
      const p = atStart ? pts[0] : pts[pts.length - 1];
      const q = atStart ? pts[1] : pts[pts.length - 2];
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
      const cands: Item["cands"] = [];
      if (c.kind === "text") {
        const w = measureText(c.text, CARD_FONT) + 8, h = CARD_FONT + 6;
        for (const along of [22, 32, 44, 58, 74, 92]) {
          if (along > len - 8 && along > 22) continue;
          for (const side of [1, -1]) {
            for (const extra of [0, 10]) {
              const nx = -uy * side, ny = ux * side;
              const cx = p.x + ux * along + nx * (Math.abs(nx) > 0.5 ? w / 2 + 5 + extra : 0);
              const cy = p.y + uy * along + ny * (Math.abs(ny) > 0.5 ? h / 2 + 3 + extra : 0);
              const box = { x: cx - w / 2, y: cy - h / 2, w, h };
              cands.push({ box, base: baseScore(box, s.edge.id, own) + along * 0.4 + extra, apply: () => { result[idx] = { ...c, x: box.x + box.w / 2, y: box.y + CARD_FONT }; route.cardinalities = result; } });
            }
          }
        }
      } else {
        // Simbol crow's-foot harus tetap DI ATAS garis (notasi standar): tidak digeser menyamping,
        // hanya jarak dari entitas yang dicoba beberapa kandidat untuk menghindari tumpang tindih.
        // Entitas tempat simbol menempel (atStart → s.from, selain itu → s.to) dikecualikan dari
        // pemeriksaan tabrakan: bersentuhan dengannya memang disengaja (bagian dari notasi).
        const ownNodeId = atStart ? s.from.id : s.to.id;
        for (const start of [0, 10, 20, 32, 46]) {
          if (start > 0 && start > len) continue;
          const bx = p.x + ux * start, by = p.y + uy * start;
          const box = cardBox({ ...c, x: bx, y: by, ux, uy });
          cands.push({ box, base: baseScore(box, s.edge.id, own, ownNodeId) + start * 0.4, apply: () => { result[idx] = { ...c, x: bx, y: by, ux, uy }; route.cardinalities = result; } });
        }
      }
      items.push({ cands });
    });
  }

  // Label garis.
  for (const s of scene) {
    const route = s.route;
    const label = route.label;
    if (!label || route.points.length < 2) continue;
    if (s.from.type === "lifeline" && s.to.type === "lifeline") {
      const box = labelBox(label);
      items.push({ cands: [{ box, base: 0, apply: () => {} }] });
      continue;
    }
    const pts = route.points;
    const own = segments(pts);
    // Varian tata letak: asli, lalu dibungkus lebih sempit (2–3 baris) bila ruang sempit.
    const text = s.edge.label ?? label.lines.join(" ");
    const variants = [label, ...[120, 90].map((mw) => layoutPlainLabel(text, mw)).filter((v): v is NonNullable<typeof v> => Boolean(v) && v!.lines.length > label.lines.length)];
    const raw: { box: Box; layout: EdgeLabelLayout; rank: number }[] = [{ box: labelBox(label), layout: label, rank: 0 }];
    const byLength = [...own].sort((a, b) => Math.hypot(b[1].x - b[0].x, b[1].y - b[0].y) - Math.hypot(a[1].x - a[0].x, a[1].y - a[0].y));
    // Label keputusan (Ya/Tidak) harus dekat titik asal agar jelas milik cabang mana.
    const decision = s.from.type === "decision";
    const segs = decision ? own.slice(0, 2) : byLength;
    variants.forEach((v, vi) => {
      const w = v.width, h = v.height;
      segs.forEach(([p, q], si) => {
        const vertical = p.x === q.x;
        // t di luar [0,1] (sedikit melewati ujung garis): jaring pengaman saat label lebih lebar
        // dari garisnya sendiri (kata tunggal panjang di garis pendek ERD/class padat) dan posisi
        // di antara kedua ujung selalu bentrok dengan garis lain yang melintas di tengah.
        (decision ? [0.15, 0.35, 0.6] : [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9, -0.2, 1.2]).forEach((t, ti) => {
          const mx = p.x + (q.x - p.x) * t, my = p.y + (q.y - p.y) * t;
          const rank = vi * 40 + si * 10 + ti * 2;
          // Jarak tegak lurus tambahan (selain yang dekat garis): jaring pengaman untuk ERD/class padat
          // di mana banyak label berebut ruang dekat garis yang sama; hanya dipakai bila kandidat dekat
          // garis semuanya bentrok (skor dasarnya lebih tinggi lewat `extra`, jadi tidak jadi pilihan utama).
          for (const extra of [0, 18, 36, 60, 84]) {
            if (vertical) raw.push({ box: { x: mx + 6 + extra, y: my - h / 2, w, h }, layout: v, rank: rank + extra }, { box: { x: mx - 6 - w - extra, y: my - h / 2, w, h }, layout: v, rank: rank + 1 + extra });
            else raw.push({ box: { x: mx - w / 2, y: my - h - 4 - extra, w, h }, layout: v, rank: rank + extra }, { box: { x: mx - w / 2, y: my + 4 + extra, w, h }, layout: v, rank: rank + 1 + extra });
          }
        });
      });
    });
    items.push({ cands: raw.map((c) => ({ box: c.box, base: baseScore(c.box, s.edge.id, own) + c.rank, apply: () => { route.label = { ...c.layout, x: c.box.x + c.box.w / 2, y: c.box.y + c.box.h / 2 }; } })) });
  }

  // Penempatan serakah; diulang dengan item bermasalah didahulukan, ambil susunan terbaik.
  const run = (order: number[]) => {
    const placed: Box[] = [];
    const choice = new Array<number>(items.length).fill(0);
    const cost = new Array<number>(items.length).fill(0);
    for (const idx of order) {
      let best = 0, bestScore = Infinity;
      items[idx].cands.forEach((c, ci) => {
        let s = c.base;
        for (const p of placed) if (boxesOverlap(c.box, p, 2)) s += 10_000;
        if (s < bestScore) { bestScore = s; best = ci; }
      });
      choice[idx] = best;
      cost[idx] = bestScore;
      placed.push(items[idx].cands[best].box);
    }
    return { choice, cost, total: cost.reduce((a, b) => a + b, 0) };
  };
  let order = items.map((_, i) => i);
  let best = run(order);
  for (let round = 0; round < 6; round += 1) {
    const bad = order.filter((i) => best.cost[i] >= 600);
    if (!bad.length) break;
    order = [...bad, ...order.filter((i) => !bad.includes(i))];
    const next = run(order);
    if (next.total < best.total) best = next;
  }
  items.forEach((item, i) => item.cands[best.choice[i]].apply());
}

// ---------------------------------------------------------------------------
// Audit kerapian
// ---------------------------------------------------------------------------

export interface AuditIssue { kind: string; detail: string }

export function auditScene(scene: SceneEdge[], nodes: DiagramNode[]): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const name = (n: DiagramNode) => `"${n.text || n.id}"`;
  const solid = nodes.filter((n) => !["lifeline", "fragment", "activation"].includes(n.type));
  const isAncestor = (a: DiagramNode, b: DiagramNode) => {
    let p = b.parentId;
    while (p) { if (p === a.id) return true; p = nodes.find((n) => n.id === p)?.parentId; }
    return false;
  };
  // 1. Kotak saling menimpa.
  for (let i = 0; i < solid.length; i += 1) for (let j = i + 1; j < solid.length; j += 1) {
    const a = solid[i], b = solid[j];
    if (isAncestor(a, b) || isAncestor(b, a)) continue;
    if (boxesOverlap(nodeBox(a), nodeBox(b), 4)) issues.push({ kind: "kotak-menimpa", detail: `${name(a)} dan ${name(b)}` });
  }
  // 2. Garis menembus kotak lain (dihitung dari bentuk sebenarnya: oval/belah ketupat/kotak).
  const insideShape = (n: DiagramNode, x: number, y: number) => {
    const r = nodeBox(n);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, a = r.w / 2 - 3, b = r.h / 2 - 3;
    if (a <= 0 || b <= 0) return false;
    const dx = Math.abs(x - cx) / a, dy = Math.abs(y - cy) / b;
    if (n.type === "decision") return dx + dy < 1;
    if (["start", "end", "usecase", "connector"].includes(n.type)) return dx * dx + dy * dy < 1;
    if (n.type === "actor") return dx < 0.6 && dy < 1;
    return dx < 1 && dy < 1;
  };
  for (const s of scene) {
    if (s.from.type === "lifeline") continue;
    for (const [p, q] of segments(s.route.points)) {
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      const steps = Math.max(2, Math.ceil(len / 4));
      for (const n of solid) {
        if (n.id === s.from.id || n.id === s.to.id || isAncestor(n, s.from) || isAncestor(n, s.to)) continue;
        let hit = false;
        for (let k = 0; k <= steps && !hit; k += 1) hit = insideShape(n, p.x + ((q.x - p.x) * k) / steps, p.y + ((q.y - p.y) * k) / steps);
        if (hit) { issues.push({ kind: "garis-menembus", detail: `${name(s.from)}→${name(s.to)} menembus ${name(n)}` }); break; }
      }
    }
  }
  // 2b. Garis aktor lain melintasi figur atau nama aktor.
  for (const actor of solid.filter((n) => n.type === "actor")) {
    const lines = actor.lines?.length ? actor.lines : [actor.text];
    const lw = Math.max(...lines.map((l) => measureText(l, 22, true)));
    const r = nodeBox(actor);
    const zone: Box = { x: Math.min(r.x, r.x + r.w / 2 - lw / 2), y: r.y, w: Math.max(r.w, lw), h: r.h + 15 + lines.length * 26 };
    const labelZone: Box = { x: r.x + r.w / 2 - lw / 2, y: r.y + r.h + 12, w: lw, h: 6 + lines.length * 26 };
    for (const s of scene) {
      const own = s.from.id === actor.id || s.to.id === actor.id;
      if (segments(s.route.points).some(([p, q]) => segmentHitsBox(p, q, own ? labelZone : zone, 0))) issues.push({ kind: own ? "garis-menembus-nama-aktor" : "garis-menembus-aktor", detail: `${name(s.from)}→${name(s.to)} melintasi aktor ${name(actor)}` });
    }
  }
  // 3. Garis berimpit (searah, menumpuk) dengan garis lain.
  for (let i = 0; i < scene.length; i += 1) for (let j = i + 1; j < scene.length; j += 1) {
    const A = segments(scene[i].route.points), B = segments(scene[j].route.points);
    const shareEnd = [scene[i].from.id, scene[i].to.id].some((id) => id === scene[j].to.id);
    let hit = false;
    for (const [a, b] of A) for (const [c, d] of B) {
      if (a.x === b.x && c.x === d.x && Math.abs(a.x - c.x) < 6) {
        const lo = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)), hi = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
        if (hi - lo > 10) hit = true;
      } else if (a.y === b.y && c.y === d.y && Math.abs(a.y - c.y) < 6) {
        const lo = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)), hi = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
        if (hi - lo > 10) hit = true;
      }
    }
    // Dua garis menuju node yang sama boleh menyatu di ujung (pertemuan alur).
    if (hit && !shareEnd) issues.push({ kind: "garis-berimpit", detail: `${name(scene[i].from)}→${name(scene[i].to)} dengan ${name(scene[j].from)}→${name(scene[j].to)}` });
  }
  // 4. Label/kardinalitas menimpa bentuk, label lain, atau garis lain.
  // Simbol kardinalitas (bukan "text") sengaja bersentuhan dengan entitas tempatnya menempel
  // (`ownNode`); itu bukan tabrakan, jadi dikecualikan dari pemeriksaan "menimpa kotak" untuk node itu saja.
  const annotations: { box: Box; owner: string; text: string; ownNode?: string }[] = [];
  for (const s of scene) {
    if (s.route.label) annotations.push({ box: labelBox(s.route.label), owner: s.edge.id, text: s.route.label.lines.join(" ") });
    s.route.cardinalities?.forEach((c, idx) => {
      const atStart = idx === 0 && Boolean(s.edge.fromCardinality);
      annotations.push({ box: cardBox(c), owner: s.edge.id, text: c.text, ownNode: c.kind === "text" ? undefined : (atStart ? s.from.id : s.to.id) });
    });
  }
  const markers = markerBoxes(scene);
  annotations.forEach((a, i) => {
    for (const n of solid) { if (n.id === a.ownNode) continue; if (boxHitsNode(a.box, n, 1)) issues.push({ kind: "label-menimpa-kotak", detail: `"${a.text}" menimpa ${name(n)}` }); }
    if (markers.some((m) => m.edgeId !== a.owner && boxesOverlap(a.box, m.box, 0))) issues.push({ kind: "label-menimpa-panah", detail: `"${a.text}" menimpa mata panah/belah ketupat` });
    for (let j = i + 1; j < annotations.length; j += 1) if (boxesOverlap(a.box, annotations[j].box, 0)) issues.push({ kind: "label-menimpa-label", detail: `"${a.text}" dan "${annotations[j].text}"` });
    for (const s of scene) {
      if (s.edge.id === a.owner || s.from.type === "lifeline") continue;
      if (segments(s.route.points).some(([p, q]) => segmentHitsBox(p, q, a.box, -1))) { issues.push({ kind: "label-menutup-garis", detail: `"${a.text}" menutup garis ${name(s.from)}→${name(s.to)}` }); break; }
    }
  });
  // 5. Ujung garis harus menempel pada kotak asal & tujuan (panah tidak melayang), ruas ujung cukup panjang.
  for (const s of scene) {
    const pts0 = s.route.points;
    if (s.from.type !== "lifeline" && pts0.length > 2) {
      const seg = (i: number) => Math.abs(pts0[i].x - pts0[i - 1].x) + Math.abs(pts0[i].y - pts0[i - 1].y);
      if (seg(1) < 8 || seg(pts0.length - 1) < 16) issues.push({ kind: "patahan-pendek", detail: `${name(s.from)}→${name(s.to)}` });
    }
  }
  for (const s of scene) {
    if (s.from.type === "lifeline" || s.route.points.length < 2) continue;
    const touches = (pt: Point, n: DiagramNode) => {
      const r = nodeBox(n);
      return pt.x >= r.x - 14 && pt.x <= r.x + r.w + 14 && pt.y >= r.y - 14 && pt.y <= r.y + r.h + 14;
    };
    const pts = s.route.points;
    if (!touches(pts[0], s.from)) issues.push({ kind: "ujung-lepas", detail: `awal ${name(s.from)}→${name(s.to)}` });
    if (!touches(pts[pts.length - 1], s.to)) issues.push({ kind: "ujung-lepas", detail: `akhir ${name(s.from)}→${name(s.to)}` });
  }
  return issues;
}
