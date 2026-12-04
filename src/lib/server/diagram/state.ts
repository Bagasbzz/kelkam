/**
 * Proyek Diagram (U2, RENCANA bagian 36): satu proyek berisi banyak diagram, riwayat chat, bahan, dan rencana.
 * Disimpan di `projects.metadata` (kind "diagram"), tanpa tabel baru.
 */
import { z } from "zod";
import { DIAGRAM_TYPES, type DiagramEdge, type DiagramNode, type DiagramType } from "@/lib/types/diagram";

export const MAX_DIAGRAMS = 24;
export const MAX_DIAGRAM_VERSIONS = 5;
export const MAX_PLAN_ITEMS = 12;
export const MAX_DIAGRAM_MATERIALS = 12;
export const MAX_CHAT_MESSAGES = 60;
export const MAX_CHAT_CONTENT = 4000;
/** Batas ukuran data satu diagram (node/edge hasil susun) agar metadata proyek tetap kecil. */
export const MAX_DIAGRAM_JSON = 400_000;

export class DiagramProjectError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const diagramType = z.enum(DIAGRAM_TYPES as unknown as [DiagramType, ...DiagramType[]]);

/** Data render: node/edge dari editor/pipeline. Bentuk detail divalidasi validateDiagramData, bukan di sini. */
export const diagramDataSchema = z.object({
  nodes: z.array(z.record(z.string(), z.unknown())).max(400),
  edges: z.array(z.record(z.string(), z.unknown())).max(800),
  lanes: z.array(z.string().max(60)).max(8).default([]),
  laneWidth: z.number().finite().min(80).max(2000).optional(),
});
export interface DiagramData { nodes: DiagramNode[]; edges: DiagramEdge[]; lanes: string[]; laneWidth?: number }

const versionSchema = z.object({ at: z.string(), source: z.enum(["ai", "user"]), title: z.string().max(160), data: diagramDataSchema });

export const diagramItemSchema = z.object({
  id: z.string().uuid(),
  type: diagramType,
  title: z.string().max(160),
  data: diagramDataSchema,
  source: z.enum(["ai", "user"]),
  planKey: z.string().max(40).optional(),
  updatedAt: z.string(),
  versions: z.array(versionSchema).max(MAX_DIAGRAM_VERSIONS).default([]),
});
export type DiagramItem = Omit<z.infer<typeof diagramItemSchema>, "data" | "versions"> & {
  data: DiagramData;
  versions: Array<Omit<z.infer<typeof versionSchema>, "data"> & { data: DiagramData }>;
};

export const planItemInputSchema = z.object({
  key: z.string().trim().min(1).max(40).regex(/^[a-z0-9_-]+$/i),
  type: diagramType,
  title: z.string().trim().min(1).max(160),
  scope: z.string().trim().max(400),
  sources: z.array(z.string().trim().max(200)).max(10).optional(),
}).strict();
export const planInputSchema = z.object({
  summary: z.string().trim().max(600).optional(),
  items: z.array(planItemInputSchema).min(1).max(MAX_PLAN_ITEMS),
}).strict();
export type DiagramPlanInput = z.infer<typeof planInputSchema>;
const planSchema = planInputSchema.extend({ updatedAt: z.string(), runId: z.string().max(100) });
export type DiagramPlan = z.infer<typeof planSchema>;

const chatMessageSchema = z.object({
  id: z.string().max(100),
  role: z.enum(["user", "assistant"]),
  content: z.string().max(MAX_CHAT_CONTENT),
  at: z.string(),
  runId: z.string().max(100).optional(),
  options: z.array(z.string().max(200)).max(8).optional(),
});
export type DiagramChatMessage = z.infer<typeof chatMessageSchema>;

const materialSchema = z.object({
  id: z.string().max(40), fileId: z.string().max(100), title: z.string().max(200), fileName: z.string().max(200), kind: z.string().max(40),
});
export type DiagramMaterial = z.infer<typeof materialSchema>;

export const envelopeSchema = z.object({
  kind: z.literal("diagram"),
  version: z.literal(1),
  id: z.string().uuid(),
  title: z.string().max(160),
  revision: z.number().int().min(1),
  updatedAt: z.string(),
  diagrams: z.array(diagramItemSchema).max(MAX_DIAGRAMS),
  plan: planSchema.nullable().default(null),
  materials: z.array(materialSchema).max(MAX_DIAGRAM_MATERIALS).default([]),
  chat: z.array(chatMessageSchema).max(MAX_CHAT_MESSAGES).default([]),
});
export type DiagramEnvelope = Omit<z.infer<typeof envelopeSchema>, "diagrams"> & { diagrams: DiagramItem[] };

export function readEnvelope(metadata: unknown, projectId: string): DiagramEnvelope {
  const parsed = envelopeSchema.safeParse(metadata);
  if (!parsed.success || parsed.data.id !== projectId) throw new DiagramProjectError(404, "Proyek diagram tidak ditemukan.");
  return parsed.data as unknown as DiagramEnvelope;
}

export function blankEnvelope(id: string, title: string, now = new Date().toISOString()): DiagramEnvelope {
  return { kind: "diagram", version: 1, id, title, revision: 1, updatedAt: now, diagrams: [], plan: null, materials: [], chat: [] };
}

/** Riwayat versi: versi terbaru di depan, paling banyak MAX_DIAGRAM_VERSIONS. */
export function pushVersion(item: DiagramItem, now: string): DiagramItem["versions"] {
  return [{ at: item.updatedAt || now, source: item.source, title: item.title, data: item.data }, ...item.versions].slice(0, MAX_DIAGRAM_VERSIONS);
}
