/**
 * Prototipe aturan cetak diagram (bagian 36 RENCANA-PENGEMBANGAN.md, U3).
 *
 * 1. Diagram disusun dengan tema cetak (font besar, tata letak padat, lebar lane menyesuaikan).
 * 2. Ukuran teks saat dicetak dihitung dari SVG: Word menaruh gambar di area 529 × 618 px
 *    (A4, margin 4-4-3-3 cm) dan memperbesar gambar kecil sampai 2x.
 * 3. Bila teks di dalam kotak < 10 pt atau teks garis < 9 pt, diagram dipecah:
 *    - flowchart/activity: dipotong di antara baris, garis yang terputus diberi konektor huruf (A, B, ...);
 *    - sequence: per kelompok pesan, kepala peserta diulang, nomor pesan tetap berlanjut;
 *    - use case: per kelompok aktor;
 *    - class/ERD/state/komponen: per kelompok elemen yang saling terhubung; elemen tetangga dari bagian
 *      lain ditampilkan sebagai kotak nama saja.
 */
import { specToDiagram, type CompactSpec } from "./spec-diagram";
import { autoLayoutDiagram } from "./diagram-guard";
import { auditDiagram, diagramToSvg } from "./render-svg";
import type { AuditIssue } from "./scene";
import { FLOW_TOP_Y, PRINT_MAX_UPSCALE, PRINT_MIN_BOX_PT, PRINT_MIN_LINE_PT, PRINT_PAGE_H, PRINT_PAGE_W } from "./theme";
import { isStructuralType, type StructureSpec } from "./structure";
import { diagramToSequenceSpec } from "./sequence";
import type { DiagramEdge, DiagramNode, DiagramType } from "@/lib/types/diagram";

/** Satu gambar hasil cetak: SVG, keterangan bagian (bila dipecah), dan hasil audit kerapiannya. */
export interface PrintPart { svg: string; label?: string; audit: AuditIssue[] }
interface Laid { nodes: DiagramNode[]; edges: DiagramEdge[]; lanes: string[]; laneWidth?: number }
type Rendered = Omit<PrintPart, "label">;

export interface PrintCheck { w: number; h: number; factor: number; boxPt: number; linePt: number; ok: boolean }

/** Ukur ukuran teks saat dicetak langsung dari SVG (semua <text>, garis ditandai data-k="line"). */
export function printCheck(svg: string): PrintCheck {
  const vb = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
  const w = Number(vb?.[3] ?? 1), h = Number(vb?.[4] ?? 1);
  const factor = Math.min(PRINT_MAX_UPSCALE, PRINT_PAGE_W / w, PRINT_PAGE_H / h);
  let minBox = Infinity, minLine = Infinity;
  for (const m of svg.matchAll(/<text([^>]*)>/g)) {
    const size = Number(/font-size="([\d.]+)"/.exec(m[1])?.[1] ?? NaN);
    if (!Number.isFinite(size)) continue;
    if (/data-k="line"/.test(m[1])) minLine = Math.min(minLine, size);
    else minBox = Math.min(minBox, size);
  }
  const boxPt = Number.isFinite(minBox) ? minBox * factor * 0.75 : 99;
  const linePt = Number.isFinite(minLine) ? minLine * factor * 0.75 : 99;
  return { w, h, factor, boxPt, linePt, ok: boxPt >= PRINT_MIN_BOX_PT - 0.05 && linePt >= PRINT_MIN_LINE_PT - 0.05 };
}

const render = (d: Laid): Rendered => {
  const input = { nodes: d.nodes, edges: d.edges, lanes: d.lanes, laneWidth: d.laneWidth };
  return { svg: diagramToSvg(input), audit: auditDiagram(input) };
};
const checkOf = (r: Rendered) => printCheck(r.svg);

function layout(spec: CompactSpec, type: DiagramType): Laid {
  const raw = specToDiagram(spec, type);
  const nodes = autoLayoutDiagram(raw.nodes, raw.edges, type, raw.lanes);
  return { nodes, edges: raw.edges, lanes: raw.lanes, laneWidth: raw.laneWidth };
}

const labelParts = (parts: Rendered[]): PrintPart[] => parts.map((part, i) => ({ ...part, label: parts.length > 1 ? `bagian ${i + 1} dari ${parts.length}` : undefined }));

/** Gagal karena LEBAR: memotong ke bawah tidak menolong (mis. sequence dengan terlalu banyak peserta). */
const widthBound = (c: PrintCheck) => !c.ok && PRINT_PAGE_W / c.w <= PRINT_PAGE_H / c.h + 1e-9;

export interface PrintResult { parts: PrintPart[]; note?: string }

function finish(parts: Rendered[], type: DiagramType): PrintResult {
  const failing = parts.map(checkOf).filter((c) => !c.ok);
  const note = failing.length
    ? `Teks terkecil ${Math.min(...failing.map((c) => c.boxPt)).toFixed(1)} pt karena diagram terlalu lebar${type === "sequence" ? " (terlalu banyak peserta)" : ""}. Pecah per skenario/modul agar lebih terbaca.`
    : undefined;
  return { parts: labelParts(parts), note };
}

/** Aturan cetak (K32): dari spec, pecah bila teks kotak < 10 pt atau teks garis < 9 pt. */
export function renderForPrint(spec: CompactSpec, type: DiagramType): PrintResult {
  const flow = type === "flowchart" || type === "activity";
  const whole = layout(spec, type);
  const first = render(whole);
  if (checkOf(first).ok) return { parts: [{ ...first }] };
  const parts = flow ? splitFlow(whole)
    : type === "sequence" ? splitSequence(spec)
    : type === "usecase" ? splitUseCase(spec)
    : isStructuralType(type) ? splitStructure(spec, type)
    : [first];
  return finish(parts, type);
}

/**
 * Aturan cetak untuk diagram yang sudah tersusun (hasil edit manual di editor, tanpa spec):
 * flowchart/activity dipotong di antara baris; jenis lain digambar utuh (posisi buatan pengguna dipertahankan).
 */
export function renderLaidOutForPrint(data: Laid, type: DiagramType): PrintResult {
  const first = render(data);
  if (checkOf(first).ok || (type !== "flowchart" && type !== "activity") || !data.nodes.length) return finish([first], type);
  return finish(splitFlow(data), type);
}

type Element = NonNullable<StructureSpec["elements"]>[number];
type Relation = NonNullable<StructureSpec["relations"]>[number];

/** Susun ulang spec dari diagram tersimpan (use case dan struktural) agar bisa dipecah per kelompok. */
export function diagramToCompactSpec(nodes: DiagramNode[], edges: DiagramEdge[], type: DiagramType): CompactSpec | null {
  if (type === "sequence") return diagramToSequenceSpec(nodes, edges);
  if (type === "flowchart" || type === "activity") {
    const steps = nodes.filter((n) => ["start", "end", "process", "activity", "decision"].includes(n.type)).map((n) => {
      const out = edges.filter((e) => e.fromId === n.id);
      const yes = out.find((e) => /^(ya|yes)$/i.test((e.label || "").trim()));
      const no = out.find((e) => /^(tidak|no)$/i.test((e.label || "").trim()));
      const next = out.find((e) => e !== yes && e !== no);
      return {
        id: n.id, type: n.type as "start" | "end" | "process" | "activity" | "decision", text: n.text, lane: n.lane,
        ...(n.type === "decision" ? { yes: yes?.toId ?? n.yes, no: no?.toId ?? n.no } : { next: next?.toId }),
      };
    });
    const lanes = Array.from(new Set(nodes.map((n) => n.lane).filter((l): l is string => Boolean(l))));
    return { steps, ...(lanes.length > 1 ? { lanes } : {}) };
  }
  if (type === "usecase") {
    const actors = nodes.filter((n) => n.type === "actor");
    const actorIds = new Set(actors.map((a) => a.id));
    return {
      actors: actors.map((a) => ({ id: a.id, name: a.text, side: a.side === "right" ? "right" : "left" })),
      usecases: nodes.filter((n) => n.type === "usecase").map((u) => ({
        id: u.id,
        text: u.text,
        actors: edges.flatMap((e) => (e.toId === u.id && actorIds.has(e.fromId) ? [e.fromId] : e.fromId === u.id && actorIds.has(e.toId) ? [e.toId] : [])),
      })),
    };
  }
  if (!isStructuralType(type)) return null;
  return {
    elements: nodes.filter((n) => !n.ghost).map((n): Element => ({
      id: n.id, name: n.text, kind: n.type as Element["kind"], attributes: n.attributes, operations: n.operations, stereotype: n.stereotype, parent: n.parentId,
    })),
    relations: edges.map((e): Relation => ({
      from: e.fromId, to: e.toId, label: e.label, kind: e.relation, fromCardinality: e.fromCardinality, toCardinality: e.toCardinality,
    })),
  };
}

/**
 * Aturan cetak untuk diagram tersimpan (Laporan, Presentasi, ekspor): bila tata letak pengguna sudah memenuhi
 * batas cetak, dipakai apa adanya; bila tidak, flowchart/activity dipotong di antara baris dan jenis lain
 * disusun ulang dari isinya lalu dipecah per kelompok.
 */
export function renderDiagramForPrint(data: Laid, type: DiagramType): PrintResult {
  const flow = type === "flowchart" || type === "activity";
  if (flow) return renderLaidOutForPrint(data, type);
  const first = render(data);
  if (checkOf(first).ok) return { parts: [{ ...first }] };
  const spec = diagramToCompactSpec(data.nodes, data.edges, type);
  return spec ? renderForPrint(spec, type) : finish([first], type);
}

// ---------------------------------------------------------------------------
// Flowchart / activity: potong di antara baris + konektor huruf
// ---------------------------------------------------------------------------

const CONNECTOR = 46;

/** Posisi konektor pertama yang tidak menimpa node lain (jarak aman 12 px). */
function freeSpot(spots: { x: number; y: number }[], nodes: DiagramNode[]) {
  const pad = 12;
  const free = spots.find((s) => !nodes.some((n) => s.x < n.x + n.width + pad && s.x + CONNECTOR + pad > n.x && s.y < n.y + n.height + pad && s.y + CONNECTOR + pad > n.y));
  return free ?? spots[0];
}

function cutCandidates(nodes: DiagramNode[]): number[] {
  const spans = nodes.map((n) => [n.y - 12, n.y + n.height + 12] as const).sort((a, b) => a[0] - b[0]);
  const cuts: number[] = [];
  let end = spans[0]?.[1] ?? 0;
  for (const [s, e] of spans.slice(1)) {
    if (s > end) cuts.push((end + s) / 2);
    end = Math.max(end, e);
  }
  return cuts;
}

function splitFlow(whole: Laid): Rendered[] {
  const top = Math.min(...whole.nodes.map((n) => n.y));
  const bottom = Math.max(...whole.nodes.map((n) => n.y + n.height));
  const candidates = cutCandidates(whole.nodes);
  let fallback: Rendered[] = [render(whole)];
  for (let k = 2; k <= 8 && k <= candidates.length + 1; k += 1) {
    const cuts: number[] = [];
    for (let i = 1; i < k; i += 1) {
      const target = top + ((bottom - top) * i) / k;
      const pick = candidates.filter((c) => c > (cuts[cuts.length - 1] ?? -Infinity)).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
      if (pick === undefined) break;
      cuts.push(pick);
    }
    if (cuts.length !== k - 1) break;
    cuts.sort((a, b) => a - b);
    const svgs = buildFlowParts(whole, cuts);
    fallback = svgs;
    const checks = svgs.map(checkOf);
    if (checks.every((c) => c.ok)) return svgs;
    if (checks.some(widthBound)) break;
  }
  return fallback;
}

function buildFlowParts(whole: Laid, cuts: number[]): Rendered[] {
  const partOf = (n: DiagramNode) => {
    const cy = n.y + n.height / 2;
    let p = 0;
    while (p < cuts.length && cy > cuts[p]) p += 1;
    return p;
  };
  const byId = new Map(whole.nodes.map((n) => [n.id, n]));
  const nodePart = new Map(whole.nodes.map((n) => [n.id, partOf(n)]));
  // Huruf konektor per node tujuan, urut dari atas.
  const crossTargets = [...new Set(whole.edges.filter((e) => nodePart.get(e.fromId) !== nodePart.get(e.toId)).map((e) => e.toId))]
    .sort((a, b) => (byId.get(a)!.y - byId.get(b)!.y) || (byId.get(a)!.x - byId.get(b)!.x));
  const letter = new Map(crossTargets.map((id, i) => [id, String.fromCharCode(65 + i)]));
  const parts: Rendered[] = [];
  for (let p = 0; p <= cuts.length; p += 1) {
    const nodes: DiagramNode[] = whole.nodes.filter((n) => nodePart.get(n.id) === p).map((n) => ({ ...n }));
    const edges: DiagramEdge[] = [];
    const outCount = new Map<string, number>();
    const made = new Set<string>();
    for (const e of whole.edges) {
      const pf = nodePart.get(e.fromId)!, pt = nodePart.get(e.toId)!;
      if (pf === p && pt === p) { edges.push(e); continue; }
      const L = letter.get(e.toId)!;
      if (pf === p) {
        const src = byId.get(e.fromId)!;
        const id = `out-${L}-${e.fromId}`;
        if (!made.has(id)) {
          made.add(id);
          const forward = pt > p;
          const used = outCount.get(e.fromId) ?? 0;
          // Cabang keputusan: konektor di sisi cabangnya (Ya kanan, Tidak kiri); selain itu di bawah node.
          const preferred = e.direction === "left" ? 1 : e.direction === "right" ? 2 : forward ? 4 : 2;
          const side = [preferred, 4, 2, 1].find((s) => !(used & s))!;
          outCount.set(e.fromId, used | side);
          const cx = src.x + src.width / 2, cy = src.y + src.height / 2;
          const spots = [
            side === 4 ? { x: cx - CONNECTOR / 2, y: src.y + src.height + 40 } : side === 1 ? { x: src.x - CONNECTOR - 34, y: cy - CONNECTOR / 2 } : { x: src.x + src.width + 34, y: cy - CONNECTOR / 2 },
            { x: src.x + src.width + 34, y: cy - CONNECTOR / 2 },
            { x: src.x - CONNECTOR - 34, y: cy - CONNECTOR / 2 },
            { x: src.x + src.width + 34, y: src.y + src.height + 30 },
            { x: src.x - CONNECTOR - 34, y: src.y + src.height + 30 },
          ];
          const spot = freeSpot(spots, nodes);
          nodes.push({ id, type: "connector", text: L, lines: [L], lane: src.lane, width: CONNECTOR, height: CONNECTOR, ...spot });
        }
        edges.push({ ...e, id: `${e.id}-out`, toId: id });
      }
      if (pt === p) {
        const tgt = byId.get(e.toId)!;
        const id = `in-${L}`;
        if (!made.has(id)) {
          made.add(id);
          const forward = pf < p;
          const cx = tgt.x + tgt.width / 2, cy = tgt.y + tgt.height / 2;
          const spots = [
            forward ? { x: cx - CONNECTOR / 2, y: tgt.y - CONNECTOR - 36 } : { x: tgt.x - CONNECTOR - 34, y: cy - CONNECTOR / 2 },
            { x: tgt.x - CONNECTOR - 34, y: cy - CONNECTOR / 2 },
            { x: tgt.x + tgt.width + 34, y: cy - CONNECTOR / 2 },
            { x: tgt.x - CONNECTOR - 34, y: tgt.y - CONNECTOR - 20 },
          ];
          const spot = freeSpot(spots, nodes);
          nodes.push({ id, type: "connector", text: L, lines: [L], lane: tgt.lane, width: CONNECTOR, height: CONNECTOR, ...spot });
          edges.push({ id: `${e.id}-in`, fromId: id, toId: e.toId, dashed: false });
        }
      }
    }
    const minY = Math.min(...nodes.map((n) => n.y));
    const shift = (whole.lanes.length ? FLOW_TOP_Y : 30) - minY;
    nodes.forEach((n) => { n.y += shift; });
    parts.push(render({ nodes, edges, lanes: whole.lanes, laneWidth: whole.laneWidth }));
  }
  return parts;
}

// ---------------------------------------------------------------------------
// Sequence: per kelompok pesan, nomor pesan berlanjut
// ---------------------------------------------------------------------------

function sequencePart(spec: CompactSpec, a: number, b: number): CompactSpec {
  const messages = (spec.messages ?? []).slice(a, b);
  const inRange = (from: number, to: number) => from > a && to <= b;
  return {
    ...spec,
    messages,
    activations: (spec.activations ?? [])
      .filter((x) => x.to > a && x.from <= b)
      .map((x) => ({ ...x, from: Math.max(x.from, a + 1) - a, to: Math.min(x.to, b) - a })),
    fragments: (spec.fragments ?? [])
      .filter((f) => inRange(f.from, f.to))
      .map((f) => ({ ...f, from: f.from - a, to: f.to - a, operands: f.operands.map((o) => ({ ...o, from: o.from - a })) })),
    notes: (spec.notes ?? []).filter((n) => n.after >= a && n.after < b + (b === (spec.messages ?? []).length ? 1 : 0)).map((n) => ({ ...n, after: n.after - a })),
  };
}

function splitSequence(spec: CompactSpec): Rendered[] {
  const total = spec.messages?.length ?? 0;
  const fragments = spec.fragments ?? [];
  // Batas setelah pesan ke-i (1-based) tidak boleh memotong fragment.
  const allowed = (i: number) => !fragments.some((f) => f.from <= i && i < f.to);
  let fallback: Rendered[] = [];
  for (let k = 2; k <= Math.max(2, total); k += 1) {
    const bounds = [0];
    for (let i = 1; i < k; i += 1) {
      let at = Math.round((total * i) / k);
      for (let d = 0; d < total && !allowed(at); d += 1) at = allowed(at + d) ? at + d : allowed(at - d) ? at - d : at;
      if (at > bounds[bounds.length - 1] && at < total) bounds.push(at);
    }
    bounds.push(total);
    const svgs: Rendered[] = [];
    for (let i = 1; i < bounds.length; i += 1) {
      const [a, b] = [bounds[i - 1], bounds[i]];
      const laid = layout(sequencePart(spec, a, b), "sequence");
      laid.edges = laid.edges.map((e) => ({ ...e, label: e.label?.replace(/^(\d+)\./, (_, n: string) => `${Number(n) + a}.`) }));
      svgs.push(render(laid));
    }
    fallback = svgs;
    const checks = svgs.map(checkOf);
    if (checks.every((c) => c.ok)) return svgs;
    if (checks.some(widthBound)) break;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Use case: per kelompok aktor
// ---------------------------------------------------------------------------

function splitUseCase(spec: CompactSpec): Rendered[] {
  const actors = spec.actors ?? [];
  const usecases = spec.usecases ?? [];
  let fallback: Rendered[] = [];
  for (let k = 2; k <= actors.length; k += 1) {
    const groups: typeof actors[] = Array.from({ length: k }, () => []);
    // Kelompokkan aktor berurutan per sisi. Use case bersama (mis. Login) muncul di setiap bagian
    // yang aktornya memakai use case itu, supaya hubungan tiap aktor tetap lengkap.
    const ordered = [...actors].sort((x, y) => (x.side === y.side ? 0 : x.side === "left" ? -1 : 1));
    ordered.forEach((actor, i) => groups[Math.min(k - 1, Math.floor((i * k) / ordered.length))].push(actor));
    const svgs = groups.map((group) => {
      const ids = new Set(group.map((a) => a.id));
      const ucs = usecases
        .filter((u) => u.actors.some((id) => ids.has(id)))
        .map((u) => ({ ...u, actors: u.actors.filter((id) => ids.has(id)) }));
      return render(layout({ ...spec, actors: group, usecases: ucs }, "usecase"));
    });
    fallback = svgs;
    if (svgs.every((s) => checkOf(s).ok)) return svgs;
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// Struktural: per kelompok elemen terhubung, tetangga lintas bagian = kotak nama saja
// ---------------------------------------------------------------------------

function splitStructure(spec: CompactSpec, type: DiagramType): Rendered[] {
  const elements = spec.elements ?? [];
  const relations = spec.relations ?? [];
  // Urutan BFS dari elemen dengan relasi terbanyak supaya elemen yang berhubungan berdekatan.
  const degree = new Map(elements.map((e) => [e.id, relations.filter((r) => r.from === e.id || r.to === e.id).length]));
  const order: string[] = [];
  const seen = new Set<string>();
  const roots = [...elements].sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0));
  for (const root of roots) {
    if (seen.has(root.id) || root.parent) continue;
    const queue = [root.id];
    seen.add(root.id);
    while (queue.length) {
      const id = queue.shift()!;
      order.push(id);
      const next = relations.flatMap((r) => (r.from === id ? [r.to] : r.to === id ? [r.from] : []))
        .filter((n) => !seen.has(n))
        .sort((a, b) => (degree.get(b) ?? 0) - (degree.get(a) ?? 0));
      next.forEach((n) => { seen.add(n); queue.push(n); });
    }
  }
  let fallback: Rendered[] = [];
  const structurePart = (ids: string[]) => {
    const own = new Set(ids);
    // Anak deployment ikut induknya.
    elements.forEach((e) => { if (e.parent && own.has(e.parent)) own.add(e.id); });
    const rels = relations.filter((r) => own.has(r.from) || own.has(r.to));
    const ghosts = new Set(rels.flatMap((r) => [r.from, r.to]).filter((id) => !own.has(id)));
    const parts = elements
      .filter((e) => own.has(e.id) || ghosts.has(e.id))
      .map((e) => ghosts.has(e.id) ? { id: e.id, name: e.name, kind: e.kind, ghost: true } : e);
    return render(layout({ ...spec, elements: parts, relations: rels }, type));
  };
  // Serakah: tambah elemen (urutan BFS) ke bagian berjalan selama bagian itu masih memenuhi batas cetak.
  const groups: string[][] = [];
  let current: string[] = [];
  for (const id of order) {
    const trial = [...current, id];
    if (current.length && !checkOf(structurePart(trial)).ok) { groups.push(current); current = [id]; }
    else current = trial;
  }
  if (current.length) groups.push(current);
  // Seimbangkan dua bagian terakhir bila bagian terakhir sangat kecil.
  if (groups.length > 1 && groups[groups.length - 1].length * 3 < groups[groups.length - 2].length) {
    const merged = [...groups[groups.length - 2], ...groups[groups.length - 1]];
    const half = Math.ceil(merged.length / 2);
    const a = merged.slice(0, half), b = merged.slice(half);
    if (checkOf(structurePart(a)).ok && checkOf(structurePart(b)).ok) groups.splice(groups.length - 2, 2, a, b);
  }
  fallback = groups.map(structurePart);
  return fallback;
}
