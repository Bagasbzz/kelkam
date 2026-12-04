/**
 * Spec ringkas → node/edge mentah, tanpa AI (dipisah dari pipeline.ts agar bisa dipakai di browser,
 * mis. ekspor PNG dan aturan cetak, tanpa ikut memuat klien AI).
 */
import type { DiagramEdge, DiagramNode, DiagramType } from "@/lib/types/diagram";
import { isStructuralType, structureToDiagram, type StructureSpec } from "./structure";
import { nodeSizeFor, wrapTerminatorText } from "./node-size";
import { sequenceToDiagram, type SequenceSpec } from "./sequence";
import { LANE_START_X, laneNodeMaxWidth, laneWidthFor, NODE_MAX_WIDTH } from "./theme";

export type StepType = "start" | "end" | "process" | "activity" | "decision";

export interface CompactStep {
  id: string;
  lane?: string;
  type: StepType;
  text: string;
  next?: string;
  yes?: string;
  no?: string;
}

export interface CompactSpec extends SequenceSpec, StructureSpec {
  needsClarification?: boolean;
  clarification?: string;
  clarificationQuestions?: string[];
  title?: string;
  lanes?: string[];
  steps?: CompactStep[];
  actors?: { id: string; name: string; side?: "left" | "right" }[];
  usecases?: { id: string; text: string; actors: string[] }[];
  qualityNotes?: string[];
}

export interface RenderedDiagram {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  lanes: string[];
  /** Lebar lane saat diagram dibuat (theme.LANE_WIDTH); disimpan agar render ulang tidak salah tebak. */
  laneWidth?: number;
  title: string;
}

export const cleanId = (value: string, fallback: string) => {
  const cleaned = String(value || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return cleaned || fallback;
};

export const cleanText = (value: string, fallback: string, max = 90) => String(value || fallback).replace(/\s+/g, " ").trim().replace(/^[-•\d.)\s]+/, "").slice(0, max) || fallback;

export const wrapText = (text: string, max = 20) => {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = words.shift() || "";
  for (const word of words) {
    if (`${line} ${word}`.trim().length <= max) line = `${line} ${word}`.trim();
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 5);
};

/** Lebar wrap per tipe node: decision (belah ketupat) butuh baris lebih pendek. Terminator lewat node-size.ts. */
const wrapWidthFor = (type: string) => (type === "decision" ? 16 : 20);

/** Label node: terminator memakai wrap khusus agar konsisten dengan editor. */
const linesFor = (type: string, text: string) =>
  type === "start" || type === "end" ? wrapTerminatorText(text) : wrapText(text, wrapWidthFor(type));

/**
 * Ukuran node dihitung dari font target (theme.NODE_TARGET_FONT) dengan aturan
 * auto-fit yang sama dengan renderer → label tidak mengecil. Dengan lane,
 * lebar dibatasi lebar lane − padding agar node tidak keluar kotak lane.
 */
const nodeSize = (type: string, text: string, laneWidth: number | undefined) =>
  nodeSizeFor(type, text, laneWidth ? laneNodeMaxWidth(laneWidth) : NODE_MAX_WIDTH);

/** Spec ringkas → node/edge mentah (tanpa AI). Diekspor untuk tes layout/render. */
export function specToDiagram(spec: CompactSpec, diagramType: DiagramType): RenderedDiagram {
  if (isStructuralType(diagramType)) return { ...structureToDiagram(spec, diagramType), lanes: [], title: spec.title || `${diagramType} Diagram` };
  if (diagramType === "sequence") {
    return { ...sequenceToDiagram(spec), lanes: [], title: spec.title || "Sequence Diagram" };
  }

  if (diagramType === "usecase") {
    const actors = (spec.actors?.length ? spec.actors : [{ id: "actor-1", name: "Pengguna", side: "left" as const }]).map((actor, index) => ({
      id: cleanId(actor.id, `actor-${index + 1}`),
      name: cleanText(actor.name, `Aktor ${index + 1}`, 34),
      side: actor.side === "right" ? "right" as const : "left" as const,
    }));
    const actorIds = new Set(actors.map((actor) => actor.id));
    const usecases = (spec.usecases?.length ? spec.usecases : [{ id: "uc-1", text: spec.title || "Menggunakan Sistem", actors: [actors[0].id] }]).map((usecase, index) => {
      const connectedActors = (usecase.actors || []).map((actorId) => cleanId(actorId, "")).filter((actorId) => actorIds.has(actorId));
      return {
        id: cleanId(usecase.id, `uc-${index + 1}`),
        text: cleanText(usecase.text, `Use Case ${index + 1}`, 64),
        actors: connectedActors.length ? connectedActors : [actors[0].id],
      };
    });
    // Aktor yang tidak punya use case: sambungkan ke use case pertama supaya tidak ada aktor "menggantung".
    const usedActorIds = new Set(usecases.flatMap((u) => u.actors));
    for (const actor of actors) {
      if (!usedActorIds.has(actor.id) && usecases[0]) usecases[0].actors.push(actor.id);
    }
    const nodes: DiagramNode[] = [
      ...actors.map((a, i) => ({ id: a.id, type: "actor" as const, text: a.name, lines: wrapText(a.name, 10), x: a.side === "right" ? 850 : 150, y: 160 + i * 140, width: 60, height: 80, side: a.side || "left", pinned: true })),
      ...usecases.map((u, i) => ({ id: u.id, type: "usecase" as const, text: u.text, lines: wrapText(u.text, 18), x: 430, y: 140 + i * 120, ...nodeSizeFor("usecase", u.text), pinned: true })),
    ];
    const edges: DiagramEdge[] = usecases.flatMap((u) => u.actors.map((actorId) => ({ id: `edge-${actorId}-${u.id}`, fromId: actorId, toId: u.id, dashed: false })));
    return { nodes, edges, lanes: [], title: spec.title || "Use Case Diagram" };
  }

  const steps: CompactStep[] = spec.steps?.length ? spec.steps : [
    { id: "start", type: "start", text: "Mulai", next: "process" },
    { id: "process", type: diagramType === "activity" ? "activity" : "process", text: spec.title || "Jalankan proses utama", next: "end" },
    { id: "end", type: "end", text: "Selesai" },
  ];
  // Satu lane saja tidak memberi informasi (semua node di satu kolom tinggi) → pakai layout kolom cabang.
  // Jumlah lane/langkah tidak dipotong di sini: batasnya diperiksa validateSpec sebelum digambar.
  const lanes = spec.lanes && spec.lanes.length > 1 ? spec.lanes : [];
  const normalizedSteps: CompactStep[] = steps.map((step, index) => ({
    ...step,
    id: cleanId(step.id, `s${index + 1}`),
    type: (["start", "end", "process", "activity", "decision"].includes(step.type) ? step.type : (diagramType === "activity" ? "activity" : "process")) as StepType,
    text: cleanText(step.text, index === 0 ? "Mulai" : "Proses", 80),
    lane: step.lane && lanes.includes(step.lane) ? step.lane : lanes[0],
    next: step.next ? cleanId(step.next, "") : undefined,
    yes: step.yes ? cleanId(step.yes, "") : undefined,
    no: step.no ? cleanId(step.no, "") : undefined,
  }));
  if (normalizedSteps.length && normalizedSteps[0].type !== "start") normalizedSteps.unshift({ id: "start", type: "start", text: "Mulai", lane: lanes[0], next: normalizedSteps[0].id });
  if (normalizedSteps.length && !normalizedSteps.some((step) => step.type === "end")) normalizedSteps.push({ id: "end", type: "end", text: "Selesai", lane: lanes[lanes.length - 1] || lanes[0] });
  const validStepIds = new Set(normalizedSteps.map((step) => step.id));
  for (let index = 0; index < normalizedSteps.length; index += 1) {
    const step = normalizedSteps[index];
    const nextStep = normalizedSteps[index + 1];
    if (step.type === "end") continue;
    if (step.type === "decision") {
      if (!step.yes || !validStepIds.has(step.yes)) step.yes = nextStep?.id;
      if (!step.no || !validStepIds.has(step.no)) step.no = normalizedSteps[Math.min(index + 2, normalizedSteps.length - 1)]?.id || step.yes;
      step.next = undefined;
    } else if (!step.next || !validStepIds.has(step.next)) {
      step.next = nextStep?.id;
    }
  }
  const laneWidth = lanes.length ? laneWidthFor(lanes.length) : undefined;
  const laneX = (lane?: string) => {
    if (!laneWidth) return 500;
    const idx = Math.max(0, lanes.indexOf(lane || lanes[0]));
    return LANE_START_X + idx * laneWidth + laneWidth / 2;
  };
  const layerById = new Map<string, number>();
  normalizedSteps.forEach((step, index) => layerById.set(step.id, index));
  for (let pass = 0; pass < normalizedSteps.length; pass += 1) {
    for (const step of normalizedSteps) {
      const current = layerById.get(step.id) || 0;
      for (const targetId of [step.next, step.yes, step.no].filter(Boolean) as string[]) {
        if (!validStepIds.has(targetId)) continue;
        const targetLayer = layerById.get(targetId) || 0;
        if (targetLayer <= current && targetId !== step.id) layerById.set(targetId, current + 1);
      }
    }
  }
  const laneOffsets = new Map<string, number>();

  const nodes: DiagramNode[] = normalizedSteps.map((step, index) => {
    const type = diagramType === "activity" && step.type === "process" ? "activity" : step.type;
    const size = nodeSize(type, step.text, laneWidth);
    const lane = step.lane || "main";
    const layer = Math.min(layerById.get(step.id) ?? index, normalizedSteps.length + 2);
    const sameLayerKey = `${lane}-${layer}`;
    const offset = laneOffsets.get(sameLayerKey) || 0;
    laneOffsets.set(sameLayerKey, offset + 1);
    const y = 100 + layer * 145 + offset * 48;
    return {
      id: step.id,
      type,
      text: step.text,
      lines: linesFor(type, step.text),
      x: laneX(step.lane) - size.width / 2,
      y,
      width: size.width,
      height: size.height,
      lane: step.lane,
      yes: step.yes,
      no: step.no,
      pinned: lanes.length > 0,
    };
  });

  const edges: DiagramEdge[] = normalizedSteps.flatMap((step) => {
    const out: { id: string; fromId: string; toId: string; label?: string; direction?: "right" | "left"; dashed: boolean }[] = [];
    if (step.next && validStepIds.has(step.next)) out.push({ id: `edge-${step.id}-${step.next}`, fromId: step.id, toId: step.next, dashed: false });
    if (step.yes && validStepIds.has(step.yes)) out.push({ id: `edge-${step.id}-${step.yes}`, fromId: step.id, toId: step.yes, label: "Ya", direction: "right", dashed: false });
    if (step.no && validStepIds.has(step.no)) out.push({ id: `edge-${step.id}-${step.no}`, fromId: step.id, toId: step.no, label: "Tidak", direction: "left", dashed: false });
    return out;
  });

  return { nodes, edges, lanes, laneWidth, title: spec.title || "Diagram" };
}

