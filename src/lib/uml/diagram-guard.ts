import type { DiagramEdge, DiagramNode } from "../types/diagram";
import type { DiagramType } from "../types/diagram";
import { measureText } from "./text-fit";
import { isStructuralType, layoutStructure, structuralSpecErrors, type StructureSpec } from "./structure";
import { layoutSequence, messageKind, sequenceHeaderHeight, sequenceSpecErrors, type SequenceSpec } from "./sequence";
import {
  ACTOR_GAP,
  ACTOR_LEFT_X,
  ACTOR_RIGHT_X,
  ACTOR_TOP_Y,
  BRANCH_COLUMN,
  COLLISION_PUSH,
  FLOW_CENTER_X,
  FLOW_TOP_Y,
  LANE_PAD,
  LANE_START_X,
  laneNodeMaxWidth,
  laneWidthFor,
  NODE_MIN,
  OUTSIDE_FONT,
  OUTSIDE_LABEL_GAP,
  ROW_GAP,
  SIBLING_GAP,
  STACK_GAP,
  USECASE_CENTER_X,
  USECASE_GAP,
  USECASE_TOP_Y,
} from "./theme";
import { UML_LIMITS, overLimitMessage } from "./limits";

export type SupportedDiagramType = DiagramType;

/** Frasa jelas (selalu bersama kata "diagram", kecuali singkatan baku) per tipe. */
const STRONG_TYPE_PHRASES: [SupportedDiagramType, RegExp][] = [
  ["class", /\bclass\s+diagram\b|\bdiagram\s+(?:class|kelas)\b/g],
  ["state", /\bstate(?:\s*machine)?\s+diagram\b|\bstatechart\b|\bstate\s+machine\b|\bdiagram\s+(?:state|keadaan)\b/g],
  ["erd", /\berd\b|\bentity[\s-]relationship\b|\bdiagram\s+(?:relasi\s+entitas|entitas\s+relasi)\b/g],
  ["component", /\bcomponent\s+diagram\b|\bdiagram\s+(?:komponen|component)\b/g],
  ["deployment", /\bdeployment\s+diagram\b|\bdiagram\s+(?:deployment|penyebaran)\b/g],
  ["usecase", /\buse[\s-]?case\s+diagram\b|\bdiagram\s+use[\s-]?case\b/g],
  ["sequence", /\bsequence\s+diagram\b|\bdiagram\s+(?:sequence|sekuens(?:ial)?|urutan)\b/g],
  ["activity", /\bactivity\s+diagram\b|\bdiagram\s+(?:activity|aktivitas)\b|\bswimlane\b/g],
  ["flowchart", /\bflow\s?chart\b|\bdiagram\s+(?:alir|alur)\b/g],
];

/** Sebutan singkat yang hampir selalu berarti tipe diagram (dipakai hanya bila tidak ada frasa jelas). */
const WEAK_TYPE_PHRASES: [SupportedDiagramType, RegExp][] = [
  ["usecase", /\buse[\s-]?case\b/g],
  ["sequence", /\bsequence\b|\bsekuensial\b/g],
  ["activity", /\bactivity\b/g],
];

/** Baris yang tampak seperti kode program (tidak ikut ditebak: `class`, `state`, `component` umum di kode). */
const CODE_LINE = /[{};]\s*$|=>|^\s*(?:\/\/|\/\*|import\b|export\b|const\b|let\b|var\b|function\b|def\b|public\b|private\b|protected\b|return\b|package\b|namespace\b|using\b|#include\b|<\?php|<\/?[a-z][\w-]*[\s>])/i;

/** Hapus blok kode (```...```) dan baris yang tampak seperti kode supaya hanya kalimat pengguna yang ditebak. */
export function stripCodeForTypeGuess(prompt: string) {
  return prompt
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .split(/\r?\n/)
    .filter((line) => !CODE_LINE.test(line))
    .join("\n");
}

function firstMention(text: string, phrases: [SupportedDiagramType, RegExp][]) {
  let best: { type: SupportedDiagramType; index: number } | null = null;
  for (const [type, re] of phrases) {
    re.lastIndex = 0;
    const match = re.exec(text);
    if (match && (!best || match.index < best.index)) best = { type, index: match.index };
  }
  return best?.type ?? null;
}

/**
 * Tipe yang disebut eksplisit di prompt menang atas dropdown, supaya "buat use case ..." tidak jadi flowchart.
 * Hanya frasa jelas yang dihitung ("component diagram", "diagram komponen"), bukan kata lepas seperti "state"
 * atau "component". Bila dua tipe disebut, yang pertama muncul di kalimat yang dipakai
 * ("activity diagram dari use case login" → activity). Kode yang ditempel tidak ikut ditebak.
 */
export function inferDiagramTypeFromPrompt(prompt: string): SupportedDiagramType | null {
  const text = stripCodeForTypeGuess(prompt).toLowerCase();
  return firstMention(text, STRONG_TYPE_PHRASES) ?? firstMention(text, WEAK_TYPE_PHRASES);
}

export interface CompactStepLike {
  id: string;
  lane?: string;
  type: string;
  text: string;
  next?: string;
  yes?: string;
  no?: string;
}

export interface CompactSpecLike extends SequenceSpec, StructureSpec {
  title?: string;
  lanes?: string[];
  steps?: CompactStepLike[];
  actors?: { id: string; name: string; side?: "left" | "right" }[];
  usecases?: { id: string; text: string; actors: string[] }[];
}

export interface DiagramValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const GENERIC_PROMPT_WORDS = new Set([
  "activity",
  "alur",
  "and",
  "aplikasi",
  "atau",
  "buat",
  "dalam",
  "dan",
  "dari",
  "diagram",
  "flow",
  "flowchart",
  "ini",
  "ke",
  "of",
  "pada",
  "proses",
  "sequence",
  "sistem",
  "the",
  "untuk",
  "uml",
  "use",
  "usecase",
  "yang",
]);

function normalizedDomainWords(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .map((word) => word.replace(/(nya|kan|an)$/i, ""))
    .filter((word) => word.length >= 4 && !GENERIC_PROMPT_WORDS.has(word));
}

function findDuplicates(values: string[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  values.forEach((value) => {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  });
  return Array.from(duplicates);
}

function appendPromptCoverageWarning(
  warnings: string[],
  promptContext: string,
  diagramText: string,
) {
  const promptWords = Array.from(new Set(normalizedDomainWords(promptContext))).slice(0, 14);
  if (promptWords.length < 2) return;

  const diagramWords = new Set(normalizedDomainWords(diagramText));
  const matchedWords = promptWords.filter((word) => diagramWords.has(word));
  if (matchedWords.length === 0) {
    warnings.push(
      "Istilah inti dari kebutuhan pengguna belum terlihat pada judul atau elemen diagram. Periksa kembali kesesuaian konteks sebelum memakai hasil.",
    );
  }
}

export function validateSpec(spec: CompactSpecLike, diagramType: SupportedDiagramType, promptContext = ""): DiagramValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (isStructuralType(diagramType)) {
    errors.push(...structuralSpecErrors(spec, diagramType));
    return { ok: errors.length === 0, errors, warnings };
  }

  if (diagramType === "usecase") {
    const actors = spec.actors || [];
    const usecases = spec.usecases || [];
    if (actors.length < 1) errors.push("Diagram use case wajib punya minimal satu aktor.");
    if (usecases.length < 1) errors.push("Diagram use case wajib punya minimal satu use case.");
    if (actors.length > UML_LIMITS.actors) errors.push(overLimitMessage("Aktor", actors.length, UML_LIMITS.actors));
    if (usecases.length > UML_LIMITS.usecases) errors.push(overLimitMessage("Use case", usecases.length, UML_LIMITS.usecases));

    const duplicateActorIds = findDuplicates(actors.map((actor) => actor.id));
    const duplicateUsecaseIds = findDuplicates(usecases.map((usecase) => usecase.id));
    if (duplicateActorIds.length) errors.push(`ID aktor duplikat: ${duplicateActorIds.join(", ")}.`);
    if (duplicateUsecaseIds.length) errors.push(`ID use case duplikat: ${duplicateUsecaseIds.join(", ")}.`);

    const actorIds = new Set(actors.map((actor) => actor.id));
    actors.forEach((actor, index) => {
      if (!actor.id.trim()) errors.push(`Aktor ke-${index + 1} belum punya ID.`);
      if (!actor.name.trim()) errors.push(`Aktor ke-${index + 1} belum punya nama.`);
    });
    usecases.forEach((usecase) => {
      if (!usecase.id.trim()) errors.push(`Use case ${usecase.text || "(tanpa nama)"} belum punya ID.`);
      if (!usecase.text.trim()) errors.push(`Use case ${usecase.id || "(tanpa ID)"} belum punya label.`);
      if (!usecase.actors || usecase.actors.length === 0) {
        errors.push(`Use case ${usecase.text} belum terhubung ke aktor.`);
      }
      const unknownActors = (usecase.actors || []).filter((actorId) => !actorIds.has(actorId));
      if (unknownActors.length) {
        errors.push(`Use case ${usecase.text} mengarah ke aktor yang tidak ada: ${unknownActors.join(", ")}.`);
      }
      const duplicateActors = findDuplicates(usecase.actors || []);
      if (duplicateActors.length) {
        warnings.push(`Use case ${usecase.text} memiliki relasi aktor duplikat.`);
      }
    });

    const usedActors = new Set(usecases.flatMap((usecase) => usecase.actors || []));
    actors.filter((actor) => !usedActors.has(actor.id)).forEach((actor) => {
      warnings.push(`Aktor ${actor.name} belum terhubung ke use case mana pun.`);
    });
    appendPromptCoverageWarning(
      warnings,
      promptContext,
      [spec.title, ...actors.map((actor) => actor.name), ...usecases.map((usecase) => usecase.text)].filter(Boolean).join(" "),
    );
    return { ok: errors.length === 0, errors, warnings };
  }

  if (diagramType === "sequence") {
    const participants = spec.participants || [];
    const messages = spec.messages || [];
    if (participants.length < 2) errors.push("Sequence diagram wajib punya minimal dua participant.");
    if (messages.length < 4) errors.push("Sequence diagram wajib punya minimal empat message agar interaksi utamanya utuh.");
    // Batas jumlah participant/pesan diperiksa di sequenceSpecErrors (di bawah) agar tidak tercatat dua kali.

    const duplicateParticipantIds = findDuplicates(participants.map((participant) => participant.id));
    if (duplicateParticipantIds.length) {
      errors.push(`ID participant duplikat: ${duplicateParticipantIds.join(", ")}.`);
    }

    const participantIds = new Set(participants.map((participant) => participant.id));
    participants.forEach((participant, index) => {
      if (!participant.id.trim()) errors.push(`Participant ke-${index + 1} belum punya ID.`);
      if (!participant.name.trim()) errors.push(`Participant ke-${index + 1} belum punya nama.`);
    });
    messages.forEach((message, index) => {
      if (!participantIds.has(message.from)) {
        errors.push(`Message ke-${index + 1} berasal dari participant yang tidak ada: ${message.from}.`);
      }
      if (!participantIds.has(message.to)) {
        errors.push(`Message ke-${index + 1} menuju participant yang tidak ada: ${message.to}.`);
      }
      if (!message.text.trim()) errors.push(`Message ke-${index + 1} belum punya label.`);
    });

    const involvedParticipants = new Set(messages.flatMap((message) => [message.from, message.to]));
    participants.filter((participant) => !involvedParticipants.has(participant.id)).forEach((participant) => {
      warnings.push(`Participant ${participant.name} belum terlibat dalam message mana pun.`);
    });
    errors.push(...sequenceSpecErrors(spec));
    if (messages.length >= 4 && !messages.some((message) => messageKind(message) === "return")) {
      warnings.push("Sequence diagram belum menunjukkan respons atau return dari proses.");
    }
    appendPromptCoverageWarning(
      warnings,
      promptContext,
      [spec.title, ...participants.map((participant) => participant.name), ...messages.map((message) => message.text)].filter(Boolean).join(" "),
    );
    return { ok: errors.length === 0, errors, warnings };
  }

  const steps = spec.steps || [];
  const duplicateStepIds = findDuplicates(steps.map((step) => step.id));
  if (duplicateStepIds.length) errors.push(`ID langkah duplikat: ${duplicateStepIds.join(", ")}.`);
  const ids = new Set(steps.map((step) => step.id));
  const stepMap = new Map(steps.map((step) => [step.id, step]));
  const starts = steps.filter((step) => step.type === "start");
  const ends = steps.filter((step) => step.type === "end");

  if (steps.length < 4) errors.push("Diagram alur terlalu pendek. Minimal empat langkah.");
  if (steps.length > UML_LIMITS.flowSteps) errors.push(overLimitMessage("Langkah diagram alur", steps.length, UML_LIMITS.flowSteps));
  if ((spec.lanes?.length ?? 0) > UML_LIMITS.lanes) errors.push(overLimitMessage("Lane", spec.lanes!.length, UML_LIMITS.lanes));
  if (starts.length !== 1) errors.push("Flowchart/activity wajib punya tepat satu start.");
  if (ends.length < 1) errors.push("Flowchart/activity wajib punya minimal satu end.");

  const incomingCounts = new Map<string, number>();
  steps.forEach((step, index) => {
    if (!step.id.trim()) errors.push(`Langkah ke-${index + 1} belum punya ID.`);
    if (!step.text.trim()) errors.push(`Langkah ${step.id || `ke-${index + 1}`} belum punya label.`);
    if (step.type === "start" && !step.next) {
      errors.push("Start wajib langsung menuju langkah berikutnya.");
    }

    if (step.type === "decision") {
      if (!step.yes || !ids.has(step.yes)) errors.push(`Decision ${step.text} belum punya cabang ya yang valid.`);
      if (!step.no || !ids.has(step.no)) errors.push(`Decision ${step.text} belum punya cabang tidak yang valid.`);
      if (step.yes && step.no && step.yes === step.no) errors.push(`Decision ${step.text} tidak boleh punya cabang ya dan tidak ke langkah yang sama.`);
      if (!/[?]$/.test(step.text) && !/apakah|valid|tersedia|sesuai|cukup|berhasil/i.test(step.text)) {
        warnings.push(`Decision ${step.text} sebaiknya berupa pertanyaan yang eksplisit.`);
      }
    } else if (step.type === "end") {
      if (step.next || step.yes || step.no) {
        errors.push(`End ${step.text} tidak boleh punya koneksi keluar.`);
      }
    } else if (step.type !== "end") {
      if (!step.next || !ids.has(step.next)) errors.push(`Langkah ${step.text} belum punya next yang valid.`);
    }

    if (step.next === step.id || step.yes === step.id || step.no === step.id) {
      errors.push(`Langkah ${step.text} tidak boleh mengarah ke dirinya sendiri.`);
    }

    [step.next, step.yes, step.no].filter(Boolean).forEach((target) => {
      if (!target || !ids.has(target)) return;
      incomingCounts.set(target, (incomingCounts.get(target) || 0) + 1);
    });
  });

  const start = starts[0];
  if (start) {
    if ((incomingCounts.get(start.id) || 0) > 0) {
      errors.push("Start tidak boleh memiliki koneksi masuk.");
    }

    const reachable = new Set<string>();
    const queue = [start.id];
    let guard = 0;

    while (queue.length && guard < steps.length * 6) {
      const currentId = queue.shift();
      if (!currentId || reachable.has(currentId)) continue;
      reachable.add(currentId);
      const current = stepMap.get(currentId);
      if (!current) continue;

      [current.next, current.yes, current.no].filter(Boolean).forEach((target) => {
        if (target && ids.has(target)) queue.push(target);
      });
      guard += 1;
    }

    const unreachable = steps.filter((step) => !reachable.has(step.id));
    if (unreachable.length) {
      errors.push(`Ada langkah yang tidak terhubung dari start: ${unreachable.slice(0, 3).map((step) => step.text).join(", ")}.`);
    }

    const reachesEnd = (fromId: string, seen = new Set<string>(), depth = 0): boolean => {
      if (depth > steps.length + 2 || seen.has(fromId)) return false;
      const current = stepMap.get(fromId);
      if (!current) return false;
      if (current.type === "end") return true;
      const nextSeen = new Set(seen);
      nextSeen.add(fromId);
      const targets = [current.next, current.yes, current.no].filter(Boolean) as string[];
      return targets.some((target) => reachesEnd(target, nextSeen, depth + 1));
    };

    steps.filter((step) => reachable.has(step.id) && step.type !== "end").forEach((step) => {
      if (!reachesEnd(step.id)) {
        errors.push(`Langkah ${step.text} tidak memiliki jalur menuju akhir proses.`);
      }
    });
  }

  if (diagramType === "activity") {
    const lanes = spec.lanes || [];
    if (lanes.length < 2) {
      errors.push("Activity diagram wajib punya minimal dua lane agar tanggung jawab aktor dan sistem jelas.");
    }
    const duplicateLanes = findDuplicates(lanes);
    if (duplicateLanes.length) errors.push(`Nama lane duplikat: ${duplicateLanes.join(", ")}.`);
    const knownLanes = new Set(lanes);
    steps.forEach((step) => {
      if (!step.lane || !knownLanes.has(step.lane)) {
        errors.push(`Langkah ${step.text} belum ditempatkan pada lane yang valid.`);
      }
    });

    const normalizedPrompt = promptContext.toLowerCase();
    const stepText = steps.map((step) => step.text.toLowerCase()).join(" ");
    if (/login|masuk|autentikasi/.test(normalizedPrompt)) {
      if (!/username|password|kredensial|login/.test(stepText)) warnings.push("Alur login sebaiknya memuat langkah input kredensial atau aksi login yang jelas.");
      if (!/valid|verifikasi|cek/.test(stepText)) warnings.push("Alur login sebaiknya memuat proses validasi kredensial oleh sistem.");
      if (!/dashboard|beranda|sesi|akses/.test(stepText)) warnings.push("Alur login sebaiknya menunjukkan hasil akhir seperti sesi aktif atau dashboard.");
    }
  }

  const duplicateLabels = findDuplicates(
    steps.map((step) => step.text.trim().toLowerCase()).filter(Boolean),
  );
  if (duplicateLabels.length) {
    warnings.push("Ada label langkah yang berulang; pastikan setiap simbol mewakili aksi yang berbeda.");
  }
  appendPromptCoverageWarning(
    warnings,
    promptContext,
    [spec.title, ...(spec.lanes || []), ...steps.map((step) => step.text)].filter(Boolean).join(" "),
  );

  return { ok: errors.length === 0, errors, warnings };
}

export function validateDiagramData(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  diagramType: SupportedDiagramType,
): DiagramValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const nodeIds = new Set(nodes.map((node) => node.id));
  const duplicateNodeIds = findDuplicates(nodes.map((node) => node.id));
  const duplicateEdgeIds = findDuplicates(edges.map((edge) => edge.id));

  if (duplicateNodeIds.length) errors.push(`ID node render duplikat: ${duplicateNodeIds.join(", ")}.`);
  if (duplicateEdgeIds.length) errors.push(`ID edge render duplikat: ${duplicateEdgeIds.join(", ")}.`);

  nodes.forEach((node) => {
    const coordinates = [node.x, node.y, node.width, node.height];
    if (coordinates.some((value) => !Number.isFinite(value))) {
      errors.push(`Node ${node.text || node.id} memiliki koordinat atau ukuran yang tidak valid.`);
    }
    if (node.width <= 0 || node.height <= 0) {
      errors.push(`Node ${node.text || node.id} memiliki ukuran nol atau negatif.`);
    }
    if (node.x < 0 || node.y < 0) {
      warnings.push(`Node ${node.text || node.id} berada di luar area kanvas positif.`);
    }
  });

  const edgePairs = new Set<string>();
  edges.forEach((edge) => {
    if (!nodeIds.has(edge.fromId)) errors.push(`Edge ${edge.id} berasal dari node yang tidak ada: ${edge.fromId}.`);
    if (!nodeIds.has(edge.toId)) errors.push(`Edge ${edge.id} menuju node yang tidak ada: ${edge.toId}.`);
    if (edge.y !== undefined && !Number.isFinite(edge.y)) errors.push(`Edge ${edge.id} memiliki posisi pesan tidak valid.`);
    if (edge.fromId === edge.toId && diagramType !== "sequence" && !isStructuralType(diagramType)) errors.push(`Edge ${edge.id} tidak boleh menghubungkan node ke dirinya sendiri.`);
    const pair = `${edge.fromId}->${edge.toId}:${(edge.label || "").trim().toLowerCase()}`;
    if (edgePairs.has(pair)) warnings.push(`Relasi render duplikat ditemukan: ${edge.fromId} ke ${edge.toId}.`);
    edgePairs.add(pair);
  });

  if (diagramType === "sequence") {
    const lifelines = new Map(nodes.filter((n) => n.type === "lifeline").map((n) => [n.id, n]));
    nodes.forEach((n) => {
      if (n.attachTo?.some((id) => !lifelines.has(id))) errors.push(`Elemen ${n.id} mengacu ke lifeline yang tidak ada.`);
      if (n.type === "activation" && n.attachTo?.length !== 1) errors.push(`Activation ${n.id} wajib menempel pada satu lifeline.`);
      if (["note", "ref", "fragment"].includes(n.type) && !n.attachTo?.length) errors.push(`Elemen ${n.id} wajib memiliki participant terkait.`);
      if (n.depth !== undefined && (!Number.isInteger(n.depth) || n.depth < 0 || n.depth > 5)) errors.push(`Depth ${n.id} tidak valid.`);
      if (n.operands?.some((o) => !Number.isFinite(o.y) || o.y < n.y || o.y > n.y + n.height)) errors.push(`Operand ${n.id} berada di luar fragment.`);
      if (n.type === "fragment" && (!n.operands?.length || (n.fragmentKind === "alt" && n.operands.length < 2))) errors.push(`Fragment ${n.id} belum memiliki operand yang lengkap.`);
    });
    edges.forEach((e) => {
      const from = lifelines.get(e.fromId), to = lifelines.get(e.toId);
      if (!from || !to || !Number.isFinite(e.y)) { errors.push(`Pesan ${e.id} memerlukan dua lifeline dan posisi y valid.`); return; }
      if (from.id === to.id && !["sync", "async"].includes(messageKind(e))) errors.push(`Self-message ${e.id} hanya boleh sync/async.`);
      const y = e.y!;
      if (y < from.y + sequenceHeaderHeight(from.participantKind) || y > from.y + from.height || y < to.y + (messageKind(e) === "create" ? 0 : sequenceHeaderHeight(to.participantKind)) || y > to.y + to.height) errors.push(`Pesan ${e.id} berada di luar masa hidup participant.`);
      if (messageKind(e) === "create" && (!to.created || Math.abs(y - to.y - sequenceHeaderHeight(to.participantKind) / 2) > 1)) errors.push(`Pesan create ${e.id} harus menuju kepala participant baru.`);
      if (messageKind(e) === "destroy" && (!to.destroyed || Math.abs(y - to.y - to.height) > 1)) errors.push(`Pesan destroy ${e.id} harus berakhir pada tanda X participant.`);
    });
    errors.push(...sequenceSpecErrors({ participants: [...lifelines.values()].map((n) => ({ id: n.id, name: n.text })), messages: [...edges].sort((a, b) => (a.y ?? 0) - (b.y ?? 0)).map((e) => ({ from: e.fromId, to: e.toId, text: e.label || "Pesan", kind: messageKind(e) })) }));
  }

  if (isStructuralType(diagramType)) errors.push(...structuralSpecErrors({
    elements: nodes.map((n) => ({ id: n.id, name: n.text, kind: n.type as NonNullable<StructureSpec["elements"]>[number]["kind"], attributes: n.attributes, operations: n.operations, stereotype: n.stereotype, parent: n.parentId })),
    relations: edges.map((e) => ({ from: e.fromId, to: e.toId, label: e.label, kind: e.relation, fromCardinality: e.fromCardinality, toCardinality: e.toCardinality })),
  }, diagramType));

  if (diagramType === "usecase") {
    const connected = new Set<string>();
    edges.forEach((edge) => { connected.add(edge.fromId); connected.add(edge.toId); });
    nodes.forEach((node) => {
      if (node.type === "actor" && !connected.has(node.id)) {
        errors.push(`Aktor "${node.text}" belum terhubung ke use case mana pun.`);
      }
      if (node.type === "usecase" && !connected.has(node.id)) {
        errors.push(`Use case "${node.text}" belum terhubung ke aktor mana pun.`);
      }
    });
  }

  if (diagramType !== "sequence") {
    const collisionPadding = diagramType === "usecase" ? 10 : 16;
    for (let leftIndex = 0; leftIndex < nodes.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < nodes.length; rightIndex += 1) {
        const left = nodes[leftIndex];
        const right = nodes[rightIndex];
        const isAncestor = (child: DiagramNode, ancestor: DiagramNode) => {
          let parent = child.parentId;
          const seen = new Set<string>();
          while (parent && !seen.has(parent)) { if (parent === ancestor.id) return true; seen.add(parent); parent = nodes.find((n) => n.id === parent)?.parentId; }
          return false;
        };
        if (diagramType === "deployment" && (isAncestor(left, right) || isAncestor(right, left))) continue;
        const overlaps = (
          left.x + left.width + collisionPadding > right.x
          && right.x + right.width + collisionPadding > left.x
          && left.y + left.height + collisionPadding > right.y
          && right.y + right.height + collisionPadding > left.y
        );
        if (overlaps) {
          warnings.push(`Node ${left.text} dan ${right.text} berpotensi bertumpuk.`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

// Geometri lane & jarak dari theme.ts (sama dengan DiagramCanvas & render-svg).

type FlowNode = DiagramNode & { pinned: boolean; offsetX: number; offsetY: number };

/**
 * Layout untuk flowchart & activity: layer dihitung dengan longest-path (back-edge diabaikan),
 * node ditempatkan di tengah lane masing-masing (atau kolom cabang jika tanpa lane),
 * node se-layer dalam lane yang sama dijajarkan tanpa saling tumpang tindih,
 * lalu dilakukan collision pass terakhir.
 */
function layoutFlow(nodes: DiagramNode[], edges: DiagramEdge[], laneNames: string[]): FlowNode[] {
  if (!nodes.length) return [];
  const nodeMap = new Map<string, FlowNode>(nodes.map((node) => [node.id, { ...node, pinned: true, offsetX: 0, offsetY: 0 }]));
  const nextById = new Map<string, DiagramEdge[]>();
  const incoming = new Set<string>();
  edges.forEach((edge) => {
    if (!nodeMap.has(edge.fromId) || !nodeMap.has(edge.toId) || edge.fromId === edge.toId) return;
    const list = nextById.get(edge.fromId) || [];
    list.push(edge);
    nextById.set(edge.fromId, list);
    incoming.add(edge.toId);
  });

  const roots = nodes.filter((node) => !incoming.has(node.id));
  const startNode = roots.find((node) => node.type === "start") || roots[0] || nodes[0];

  // 1) Deteksi back-edge via DFS agar loop tidak merusak perhitungan layer.
  const backEdges = new Set<string>();
  const state = new Map<string, 0 | 1 | 2>();
  const dfs = (id: string) => {
    state.set(id, 1);
    for (const edge of nextById.get(id) || []) {
      const st = state.get(edge.toId) || 0;
      if (st === 1) backEdges.add(edge.id);
      else if (st === 0) dfs(edge.toId);
    }
    state.set(id, 2);
  };
  dfs(startNode.id);
  nodes.forEach((node) => { if (!state.get(node.id)) dfs(node.id); });

  // 2) Layer = longest path dari root (forward edge saja).
  const layer = new Map<string, number>();
  const bias = new Map<string, number>();
  nodes.forEach((node) => { layer.set(node.id, 0); bias.set(node.id, 0); });
  const rankLabel = (label?: string) => {
    const l = (label || "").toLowerCase();
    if (l === "ya" || l === "yes") return 0;
    if (l === "tidak" || l === "no") return 1;
    return 2;
  };
  for (let pass = 0; pass < nodes.length + 1; pass += 1) {
    let changed = false;
    for (const node of nodes) {
      const current = layer.get(node.id) || 0;
      const outgoing = (nextById.get(node.id) || []).filter((edge) => !backEdges.has(edge.id)).sort((a, b) => rankLabel(a.label) - rankLabel(b.label));
      outgoing.forEach((edge, index) => {
        if ((layer.get(edge.toId) || 0) < current + 1) { layer.set(edge.toId, current + 1); changed = true; }
        // Bias kolom: Ya ke kanan, Tidak ke kiri, sisanya menyebar di tengah.
        const label = (edge.label || "").toLowerCase();
        const shift = label === "ya" || label === "yes" ? 1 : label === "tidak" || label === "no" ? -1 : index - Math.floor(outgoing.length / 2);
        const parentBias = bias.get(node.id) || 0;
        if (outgoing.length > 1 || shift !== 0) bias.set(edge.toId, Math.max(-1, Math.min(1, parentBias + shift)));
        else if (!bias.has(edge.toId) || bias.get(edge.toId) === 0) bias.set(edge.toId, parentBias);
      });
    }
    if (!changed) break;
  }

  // Prototipe cetak: kolom cabang dihitung ulang supaya jalur utama tetap lurus di tengah.
  //  - Cabang keputusan yang jalurnya paling panjang ke akhir proses = jalur utama (tetap di kolom induk);
  //    cabang lain ke samping (Ya kanan, Tidak kiri).
  //  - Node pertemuan (≥2 panah masuk) kembali ke kolom tengah rata-rata induknya.
  //  Dulu setiap "Ya" bergeser ke kanan dan setiap "Tidak" ke kiri, sehingga jalur utama melebar ke samping dan
  //  diagram menjadi lebar (skala cetak kecil).
  {
    const forwardOut = (id: string) => (nextById.get(id) || []).filter((edge) => !backEdges.has(edge.id));
    const dist = new Map<string, number>();
    const distTo = (id: string, seen = new Set<string>()): number => {
      if (dist.has(id)) return dist.get(id)!;
      if (seen.has(id)) return 0;
      seen.add(id);
      const value = Math.max(0, ...forwardOut(id).map((edge) => 1 + distTo(edge.toId, seen)));
      dist.set(id, value);
      return value;
    };
    const incomingForward = new Map<string, DiagramEdge[]>();
    edges.forEach((edge) => {
      if (backEdges.has(edge.id) || !nodeMap.has(edge.fromId) || !nodeMap.has(edge.toId) || edge.fromId === edge.toId) return;
      incomingForward.set(edge.toId, [...(incomingForward.get(edge.toId) || []), edge]);
    });
    const shiftOf = (edge: DiagramEdge) => {
      const siblings = forwardOut(edge.fromId);
      if (siblings.length < 2) return 0;
      const main = [...siblings].sort((a, b) => distTo(b.toId) - distTo(a.toId))[0];
      if (main.id === edge.id) return 0;
      const label = (edge.label || "").toLowerCase();
      return label === "tidak" || label === "no" || edge.direction === "left" ? -1 : 1;
    };
    const ordered = [...nodes].sort((a, b) => (layer.get(a.id) || 0) - (layer.get(b.id) || 0));
    for (const node of ordered) {
      const incoming = incomingForward.get(node.id) || [];
      if (!incoming.length) { bias.set(node.id, 0); continue; }
      const proposals = incoming.map((edge) => (bias.get(edge.fromId) || 0) + shiftOf(edge));
      const value = incoming.length === 1 ? proposals[0] : Math.trunc(proposals.reduce((s, v) => s + v, 0) / proposals.length);
      bias.set(node.id, Math.max(-1, Math.min(1, value)));
    }
  }

  // 3) Kelompokkan per (lane/kolom, layer). Grup yang tidak muat berjajar di lane ditumpuk
  //    vertikal → tinggi tumpukan ikut menentukan tinggi baris (baris berikutnya tidak naik
  //    menimpa tumpukan).
  const maxLayer = Math.max(...Array.from(layer.values()));
  const hasLanes = laneNames.length > 0;
  const laneWidth = laneWidthFor(laneNames.length);
  const laneIndex = (lane?: string) => {
    const index = laneNames.indexOf(lane || laneNames[0]);
    return index >= 0 ? index : 0;
  };
  const groupCenterX = (node: FlowNode) => {
    if (hasLanes) return LANE_START_X + laneIndex(node.lane) * laneWidth + laneWidth / 2;
    return FLOW_CENTER_X + (bias.get(node.id) || 0) * BRANCH_COLUMN;
  };
  const groups = new Map<string, FlowNode[]>();
  for (const node of nodeMap.values()) {
    const key = `${hasLanes ? laneIndex(node.lane) : bias.get(node.id) || 0}:${layer.get(node.id) || 0}`;
    const list = groups.get(key) || [];
    list.push(node);
    groups.set(key, list);
  }
  const laneSlotWidth = laneNodeMaxWidth(laneWidth);
  const stacked = new Set<FlowNode[]>();
  const rowHeight = new Array<number>(maxLayer + 1).fill(NODE_MIN.rect.height);
  for (const list of groups.values()) {
    // Cabang "Tidak" (biasanya kembali/berhenti) di atas, lanjutan "Ya" di bawahnya.
    list.sort((a, b) => (bias.get(a.id) || 0) - (bias.get(b.id) || 0));
    const l = layer.get(list[0].id) || 0;
    const totalWidth = list.reduce((sum, node) => sum + node.width, 0) + SIBLING_GAP * (list.length - 1);
    const fits = !hasLanes || totalWidth <= laneSlotWidth;
    if (!fits) stacked.add(list);
    const groupHeight = fits
      ? Math.max(...list.map((node) => node.height))
      : list.reduce((sum, node) => sum + node.height, 0) + STACK_GAP * (list.length - 1);
    rowHeight[l] = Math.max(rowHeight[l], groupHeight);
  }
  const rowY: number[] = [];
  let cursorY = FLOW_TOP_Y;
  for (let l = 0; l <= maxLayer; l += 1) {
    rowY[l] = cursorY;
    // Prototipe cetak: di bawah belah ketupat diberi ruang untuk label "Ya/Tidak" agar tidak menempel kotak.
    const hasDecision = Array.from(nodeMap.values()).some((node) => node.type === "decision" && (layer.get(node.id) || 0) === l);
    cursorY += rowHeight[l] + ROW_GAP + (hasDecision ? 34 : 0);
  }

  // 4) Tempatkan: berjajar horizontal (dipusatkan di baris) atau tumpuk vertikal.
  for (const list of groups.values()) {
    const first = list[0];
    const l = layer.get(first.id) || 0;
    const centerX = groupCenterX(first);
    if (!stacked.has(list)) {
      const totalWidth = list.reduce((sum, node) => sum + node.width, 0) + SIBLING_GAP * (list.length - 1);
      let x = centerX - totalWidth / 2;
      for (const node of list) {
        node.x = x;
        node.y = rowY[l] + (rowHeight[l] - node.height) / 2;
        x += node.width + SIBLING_GAP;
      }
    } else {
      let y = rowY[l];
      for (const node of list) {
        node.x = centerX - node.width / 2;
        node.y = y;
        y += node.height + STACK_GAP;
      }
    }
    if (hasLanes) {
      // Jaga node tetap di dalam kotak lane-nya.
      const laneLeft = LANE_START_X + laneIndex(first.lane) * laneWidth + LANE_PAD;
      const laneRight = laneLeft + laneSlotWidth;
      for (const node of list) {
        node.x = Math.max(laneLeft, Math.min(laneRight - node.width, node.x));
      }
    }
  }

  // 5) Collision pass: geser ke bawah node yang masih bertumpuk (urut dari atas).
  const ordered = Array.from(nodeMap.values()).sort((a, b) => a.y - b.y || a.x - b.x);
  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      const a = ordered[j];
      const b = ordered[i];
      const overlapX = a.x < b.x + b.width + 16 && b.x < a.x + a.width + 16;
      const overlapY = a.y < b.y + b.height + 16 && b.y < a.y + a.height + 16;
      if (overlapX && overlapY) b.y = a.y + a.height + COLLISION_PUSH;
    }
  }

  return Array.from(nodeMap.values()).map((node) => ({ ...node, x: Math.round(node.x), y: Math.round(node.y) }));
}

function layoutFlowchart(nodes: DiagramNode[], edges: DiagramEdge[], lanes: string[] = []) {
  const laneNames = lanes.length ? lanes : Array.from(new Set(nodes.map((node) => node.lane).filter(Boolean))) as string[];
  return layoutFlow(nodes, edges, laneNames);
}

function layoutActivity(nodes: DiagramNode[], edges: DiagramEdge[], lanes: string[]) {
  const laneNames = lanes.length ? lanes : Array.from(new Set(nodes.map((node) => node.lane).filter(Boolean))) as string[];
  return layoutFlow(nodes, edges, laneNames);
}

function layoutUseCase(nodes: DiagramNode[], edges: DiagramEdge[]) {
  const mapped = nodes.map((node) => ({ ...node, pinned: true, offsetX: 0, offsetY: 0 }));
  const usecases = mapped.filter((node) => node.type === "usecase");
  const actors = mapped.filter((node) => node.type === "actor");
  const nodeById = new Map(mapped.map((node) => [node.id, node]));

  // Prototipe cetak: aktor yang berbagi use case ditaruh di sisi berlawanan (kiri/kanan), sehingga garis ke
  // use case bersama datang dari dua arah dan tidak saling menyilang. Sisi dari AI dipakai sebagai urutan awal.
  if (actors.length > 1) {
    const ucsOf = (actor: DiagramNode) => new Set(edges.filter((e) => e.fromId === actor.id || e.toId === actor.id).map((e) => (e.fromId === actor.id ? e.toId : e.fromId)));
    const sets = new Map(actors.map((a) => [a.id, ucsOf(a)]));
    const shared = (a: DiagramNode, b: DiagramNode) => [...sets.get(a.id)!].filter((id) => sets.get(b.id)!.has(id)).length;
    const order = [...actors].sort((a, b) => sets.get(b.id)!.size - sets.get(a.id)!.size);
    const placedSide: Record<"left" | "right", DiagramNode[]> = { left: [], right: [] };
    for (const actor of order) {
      const cost = (side: "left" | "right") => placedSide[side].reduce((s, other) => s + shared(actor, other), 0) * 10 + placedSide[side].length;
      const preferred = actor.side === "right" ? "right" : "left";
      const other = preferred === "left" ? "right" : "left";
      const side = cost(other) < cost(preferred) ? other : preferred;
      actor.side = side;
      placedSide[side].push(actor);
    }
  }
  // Use case dikelompokkan menurut sisi aktornya (kiri, bersama, kanan).
  // Catatan: tata letak dua kolom pernah dicoba; diagram jadi lebih lebar tetapi garis menyilang kolom.
  const sideOf = (uc: DiagramNode) => {
    const sides = new Set(edges.filter((e) => e.fromId === uc.id || e.toId === uc.id)
      .map((e) => nodeById.get(e.fromId === uc.id ? e.toId : e.fromId))
      .filter((n): n is NonNullable<typeof n> => n?.type === "actor")
      .map((n) => (n.side === "right" ? "right" : "left")));
    return sides.size === 1 ? [...sides][0] : "both";
  };
  const left = usecases.filter((u) => sideOf(u) === "left");
  const right = usecases.filter((u) => sideOf(u) === "right");
  const both = usecases.filter((u) => sideOf(u) === "both");
  // Dua kolom dicoba lalu dibatalkan: garis dari aktor ke use case bersama menembus oval kolom lain.
  // Satu kolom + pemecahan otomatis per kelompok aktor lebih rapi.
  const twoColumns = false;
  if (twoColumns) {
    const ucW = Math.max(...usecases.map((u) => u.width));
    const leftX = ACTOR_LEFT_X + 85 + ucW / 2;
    const rightX = leftX + ucW + 30;
    let y = USECASE_TOP_Y - 40;
    both.forEach((node) => {
      node.x = (leftX + rightX) / 2 - node.width / 2;
      node.y = y;
      y += node.height + USECASE_GAP;
    });
    let ly = y, ry = y;
    left.forEach((node) => { node.x = leftX - node.width / 2; node.y = ly; ly += node.height + USECASE_GAP; });
    right.forEach((node) => { node.x = rightX - node.width / 2; node.y = ry; ry += node.height + USECASE_GAP; });
    actors.forEach((node) => { if (node.side === "right") node.x = rightX + ucW / 2 + 38; });
  } else {
    // Urutan: use case aktor kiri, use case bersama di tengah, use case aktor kanan → garis tidak menyilang.
    // Semua oval satu kolom dibuat sama lebar: ujung kiri/kanannya segaris sehingga garis dari aktor
    // ke oval mana pun lewat di luar oval lain.
    const ucWidth = Math.max(...usecases.map((u) => u.width));
    let nextUsecaseY = USECASE_TOP_Y;
    // Use case dikelompokkan per aktor (urutan aktor di sisinya) supaya garis tiap aktor tidak melintasi aktor lain.
    const rankOf = (uc: DiagramNode, side: "left" | "right") => {
      const sideActors = actors.filter((a) => (a.side === "right" ? "right" : "left") === side);
      const ranks = edges.filter((e) => e.fromId === uc.id || e.toId === uc.id)
        .map((e) => sideActors.findIndex((a) => a.id === (e.fromId === uc.id ? e.toId : e.fromId)))
        .filter((r) => r >= 0);
      return ranks.length ? ranks.reduce((s, r) => s + r, 0) / ranks.length : 0;
    };
    const byRank = (side: "left" | "right") => (a: DiagramNode, b: DiagramNode) => rankOf(a, side) - rankOf(b, side);
    [...[...left].sort(byRank("left")), ...both, ...[...right].sort(byRank("right"))].forEach((node) => {
      node.width = ucWidth;
      node.x = USECASE_CENTER_X + 40 - node.width / 2;
      node.y = nextUsecaseY;
      nextUsecaseY += node.height + USECASE_GAP;
    });
  }
  const rightActorX = twoColumns ? (actors.find((a) => a.side === "right")?.x ?? ACTOR_RIGHT_X) : ACTOR_RIGHT_X + 80;

  const desiredActorPositions = actors.map((node, index) => {
    const side = node.side === "right" ? "right" : "left";
    const connected = edges.filter((edge) => edge.fromId === node.id || edge.toId === node.id);
    const connectedUseCases = usecases.filter((item) => connected.some((edge) => edge.fromId === item.id || edge.toId === item.id));
    const avgY = connectedUseCases.length
      ? connectedUseCases.reduce((sum, item) => sum + ((nodeById.get(item.id)?.y || item.y) + item.height / 2), 0) / connectedUseCases.length
      : ACTOR_TOP_Y + 80 + index * 120;
    return { node, side, desiredY: Math.max(ACTOR_TOP_Y, avgY - node.height / 2) };
  });

  (["left", "right"] as const).forEach((side) => {
    let cursorY = ACTOR_TOP_Y;
    desiredActorPositions
      .filter((item) => item.side === side)
      .sort((left, right) => left.desiredY - right.desiredY)
      .forEach(({ node, desiredY }) => {
        node.x = side === "right" ? rightActorX : ACTOR_LEFT_X;
        node.y = Math.max(desiredY, cursorY);
        // Label aktor ada di bawah figur → beri ruang sebelum aktor berikutnya.
        cursorY = node.y + node.height + ACTOR_GAP + 40;
      });
  });

  // Prototipe cetak: garis ke use case di bawah aktor tidak boleh mencoret nama aktor (nama ada di bawah figur).
  // Pertama aktor diturunkan (garis ke atas tidak pernah melewati nama); bila belum cukup, aktor digeser menjauh.
  for (const actor of actors) {
    const left = actor.side !== "right";
    const lines = actor.lines?.length ? actor.lines : [actor.text];
    const half = Math.max(...lines.map((l) => measureText(l, OUTSIDE_FONT, true))) / 2;
    const linked = usecases.filter((u) => edges.some((e) => (e.fromId === actor.id && e.toId === u.id) || (e.toId === actor.id && e.fromId === u.id)));
    if (!linked.length) continue;
    const tipX = left ? Math.min(...linked.map((u) => u.x)) : Math.max(...linked.map((u) => u.x + u.width));
    const needAt = (y: number) => {
      const anchorY = y + 30, labelTop = y + actor.height + OUTSIDE_LABEL_GAP - 4;
      let need = 0;
      for (const u of linked) {
        const dy = u.y + u.height / 2 - anchorY;
        if (dy <= labelTop - anchorY) continue;
        // Pada ketinggian atas nama, garis harus sudah lebih jauh dari pusat aktor daripada tepi nama.
        need = Math.max(need, ((half - 22 + 6) * dy) / (labelTop - anchorY));
      }
      return need;
    };
    const dxOf = () => { const cx = actor.x + actor.width / 2; return left ? tipX - (cx + 22) : cx - 22 - tipX; };
    const lowest = Math.max(...linked.map((u) => u.y + u.height / 2)) - 30;
    while (needAt(actor.y) > dxOf() && actor.y < lowest) actor.y += 8;
    const need = needAt(actor.y), dx = dxOf();
    if (dx < need) actor.x += left ? -(need - dx) : need - dx;
  }
  // Aktor sisi yang sama: jaga jarak vertikal setelah diturunkan.
  (["left", "right"] as const).forEach((side) => {
    let cursor = -Infinity;
    actors.filter((a) => (a.side === "right" ? "right" : "left") === side).sort((a, b) => a.y - b.y).forEach((a) => {
      a.y = Math.max(a.y, cursor);
      cursor = a.y + a.height + ACTOR_GAP + 40;
    });
  });
  // Aktor di sisi yang sama disejajarkan (x sama) supaya garis aktor satu tidak memotong aktor lain.
  const lefts = actors.filter((a) => a.side !== "right"), rights = actors.filter((a) => a.side === "right");
  if (lefts.length > 1) { const x = Math.min(...lefts.map((a) => a.x)); lefts.forEach((a) => { a.x = x; }); }
  if (rights.length > 1) { const x = Math.max(...rights.map((a) => a.x)); rights.forEach((a) => { a.x = x; }); }

  return mapped;
}

export function autoLayoutDiagram(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  diagramType: SupportedDiagramType,
  lanes: string[] = [],
) {
  if (isStructuralType(diagramType)) return layoutStructure(nodes, edges, diagramType);
  if (diagramType === "flowchart") return layoutFlowchart(nodes, edges, lanes);
  if (diagramType === "activity") return layoutActivity(nodes, edges, lanes);
  if (diagramType === "usecase") return layoutUseCase(nodes, edges);
  if (diagramType === "sequence") return layoutSequence(nodes);
  return nodes.map((node) => ({ ...node }));
}
