import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequestFromCookie } from "@/lib/server/auth";
import { assertSameOriginJsonRequest } from "@/lib/server/csrf-origin";
import { ApiRequestError, enforceRateLimit, publicErrorResponse, readJsonBody } from "@/lib/server/request-guards";
import { controlAgentRun, findActiveAgentRun, getAgentRun } from "@/lib/server/agent-runs/engine";
import { streamAgentRun } from "@/lib/server/agent-runs/stream";
import { DIAGRAM_TYPES } from "@/lib/types/diagram";
import { startDiagramChatRun } from "./assistant";
import {
  addDiagramMaterial, createDiagramProject, deleteDiagram, deleteDiagramProject, getDiagramProject, listDiagramProjects,
  removeDiagramMaterial, renameDiagramProject, restoreDiagramVersion, saveUserDiagram,
} from "./repository";
import { DiagramProjectError, diagramDataSchema, MAX_DIAGRAMS } from "./state";

const privateHeaders = { "Cache-Control": "private, no-store" };
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: privateHeaders });
const titleSchema = z.string().trim().max(160);
const createSchema = z.object({
  title: titleSchema,
  // Pindahan sekali dari penyimpanan browser lama (uml-diagram-projects-v2).
  initial: z.array(z.object({ type: z.enum(DIAGRAM_TYPES), title: titleSchema, data: diagramDataSchema })).max(MAX_DIAGRAMS).optional(),
}).strict();
const renameSchema = z.object({ title: titleSchema }).strict();
const chatSchema = z.object({ message: z.string().trim().min(1).max(4000), activeDiagramId: z.string().uuid().optional() }).strict();
const runSchema = z.object({ runId: z.string().min(1).max(100), action: z.enum(["continue", "pause", "cancel", "resume"]) }).strict();
const materialPostSchema = z.object({
  fileId: z.string().min(1).max(100), title: z.string().trim().max(200), fileName: z.string().trim().min(1).max(200), kind: z.string().trim().min(1).max(40),
}).strict();
const materialDeleteSchema = z.object({ materialId: z.string().min(1).max(40) }).strict();
const saveSchema = z.object({ diagramId: z.string().uuid().optional(), type: z.enum(DIAGRAM_TYPES), title: titleSchema, data: z.unknown() }).strict();
const diagramIdSchema = z.object({ diagramId: z.string().uuid() }).strict();
const restoreSchema = diagramIdSchema.extend({ index: z.number().int().min(0).max(10) });

export type DiagramAction = "list" | "create" | "get" | "rename" | "delete" | "chat" | "run-get" | "run-post" | "materials-post" | "materials-delete" | "diagram-save" | "diagram-delete" | "restore";
export type DiagramRouteContext = { params: Promise<{ projectId: string }> };

async function body<T>(req: Request, schema: z.ZodType<T>, maxBytes = 64 * 1024): Promise<T> {
  const parsed = schema.safeParse(await readJsonBody<unknown>(req, maxBytes));
  if (!parsed.success) throw new ApiRequestError(400, "Input tidak valid atau melewati batas diagram.");
  return parsed.data;
}

const stream = (runId: string, ownerId: string) => {
  const response = streamAgentRun(runId, ownerId);
  response.headers.set("Cache-Control", "private, no-store, no-transform");
  return response;
};

/** Semua rute (termasuk sambung ulang) memeriksa ulang cookie berbasis database. */
export async function diagramRequest(req: Request, action: DiagramAction, context?: DiagramRouteContext): Promise<Response> {
  try {
    if (req.method !== "GET") assertSameOriginJsonRequest(req);
    const auth = await authenticateRequestFromCookie();
    if (!auth.ok) return json({ success: false, error: auth.error }, auth.status);
    const ownerId = auth.user.id;
    const polling = action === "run-get" || action === "run-post";
    const expensive = action === "chat";
    const rate = enforceRateLimit(`diagram:${polling ? "run" : expensive ? "work" : "crud"}:${ownerId}`, {
      limit: polling ? 300 : expensive ? 30 : 300, windowMs: 10 * 60 * 1000,
    });
    if (rate) { rate.headers.set("Cache-Control", privateHeaders["Cache-Control"]); return rate; }
    if (action === "list") return json({ success: true, projects: await listDiagramProjects(ownerId) });
    if (action === "create") {
      const input = await body(req, createSchema, 4 * 1024 * 1024);
      return json({ success: true, project: await createDiagramProject(ownerId, input.title, input.initial ?? []) }, 201);
    }
    const projectId = z.string().uuid().safeParse((await context?.params)?.projectId);
    if (!projectId.success) throw new ApiRequestError(404, "Proyek diagram tidak ditemukan.");
    const id = projectId.data;
    if (action === "get") return json({ success: true, project: await getDiagramProject(ownerId, id) });
    if (action === "rename") return json({ success: true, project: await renameDiagramProject(ownerId, id, (await body(req, renameSchema, 1024)).title) });
    if (action === "delete") {
      await body(req, z.object({}).strict(), 1024);
      await deleteDiagramProject(ownerId, id);
      return json({ success: true });
    }
    if (action === "materials-post") return json({ success: true, project: await addDiagramMaterial(ownerId, id, await body(req, materialPostSchema, 4 * 1024)) });
    if (action === "materials-delete") return json({ success: true, project: await removeDiagramMaterial(ownerId, id, (await body(req, materialDeleteSchema, 1024)).materialId) });
    if (action === "diagram-save") {
      const input = await body(req, saveSchema, 1024 * 1024);
      return json({ success: true, ...await saveUserDiagram(ownerId, id, input) });
    }
    if (action === "diagram-delete") return json({ success: true, project: await deleteDiagram(ownerId, id, (await body(req, diagramIdSchema, 1024)).diagramId) });
    if (action === "restore") {
      const input = await body(req, restoreSchema, 1024);
      return json({ success: true, project: await restoreDiagramVersion(ownerId, id, input.diagramId, input.index) });
    }
    if (action === "chat") {
      const input = await body(req, chatSchema, 8 * 1024);
      const active = await findActiveAgentRun(ownerId, "diagram", id);
      if (active) throw new ApiRequestError(409, "AI masih bekerja di proyek ini. Tunggu atau hentikan dulu.");
      return stream((await startDiagramChatRun(ownerId, id, input)).id, ownerId);
    }
    // Run saja bukan bukti kepemilikan proyek yang sudah dihapus.
    await getDiagramProject(ownerId, id);
    if (action === "run-get") return json({ success: true, run: await findActiveAgentRun(ownerId, "diagram", id) });
    const input = await body(req, runSchema, 2048);
    const run = await getAgentRun(input.runId, ownerId);
    if (!run || run.kind !== "diagram" || run.sessionId !== id) throw new ApiRequestError(404, "Run tidak ditemukan.");
    if (input.action === "pause" || input.action === "cancel") return json({ success: true, run: await controlAgentRun(run.id, ownerId, input.action) });
    if (input.action === "resume") await controlAgentRun(run.id, ownerId, "resume");
    return stream(run.id, ownerId);
  } catch (error) {
    if (error instanceof DiagramProjectError) return json({ success: false, error: error.message }, error.status);
    const response = publicErrorResponse(error, "Permintaan diagram gagal diproses.");
    response.headers.set("Cache-Control", privateHeaders["Cache-Control"]);
    return response;
  }
}
