/**
 * Penyimpanan proyek Diagram di tabel `projects` (metadata kind "diagram"). Semua tulis memakai kunci baris
 * (`FOR UPDATE`) dengan pemilik di kueri yang sama. Tulisan dari run AI hanya diterima bila klaim worker masih sah.
 */
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { isDiagramType, type DiagramEdge, type DiagramNode, type DiagramType } from "@/lib/types/diagram";
import { validateDiagramData } from "@/lib/uml/diagram-guard";
import {
  blankEnvelope, DiagramProjectError, diagramDataSchema, MAX_CHAT_CONTENT, MAX_CHAT_MESSAGES, MAX_DIAGRAM_JSON, MAX_DIAGRAM_MATERIALS,
  MAX_DIAGRAMS, planInputSchema, pushVersion, readEnvelope,
  type DiagramChatMessage, type DiagramData, type DiagramEnvelope, type DiagramItem, type DiagramPlanInput,
} from "./state";

type Tx = Prisma.TransactionClient;
const nowIso = () => new Date().toISOString();

async function locked(tx: Tx, ownerId: string, projectId: string) {
  const rows = await tx.$queryRaw<Array<{ metadata: unknown }>>`
    SELECT metadata FROM projects WHERE project_id = ${projectId} AND owner_id = ${ownerId} FOR UPDATE
  `;
  if (!rows.length) throw new DiagramProjectError(404, "Proyek diagram tidak ditemukan.");
  return readEnvelope(rows[0].metadata, projectId);
}

async function write(tx: Tx, ownerId: string, state: DiagramEnvelope, bump = true) {
  const next = bump ? { ...state, revision: state.revision + 1, updatedAt: nowIso() } : state;
  await tx.project.updateMany({ where: { projectId: state.id, ownerId }, data: { metadata: next as unknown as Prisma.InputJsonValue } });
  return next;
}

/** Klaim worker run AI masih sah (run belum dijeda/dihentikan, lock belum diambil worker lain). */
async function assertClaim(tx: Tx, ownerId: string, projectId: string, runId: string, claimToken: string | undefined) {
  const runs = await tx.$queryRaw<Array<{ status: string; control: string | null; lockToken: string | null }>>`
    SELECT status, control, lock_token AS "lockToken" FROM agent_runs
    WHERE id = ${runId} AND owner_id = ${ownerId} AND kind = 'diagram' AND session_id = ${projectId} FOR UPDATE
  `;
  const run = runs[0];
  if (!run) throw new DiagramProjectError(404, "Run tidak ditemukan.");
  if (!claimToken || run.lockToken !== claimToken) throw new DiagramProjectError(409, "Klaim worker sudah berubah. Tulisan worker lama ditolak.");
  if (run.status !== "running" || run.control) throw new DiagramProjectError(409, "Run telah dijeda atau dihentikan.");
}

/** Ringkasan untuk klien (tanpa versi lama agar ringan). */
export function projectPayload(state: DiagramEnvelope) {
  return {
    id: state.id, title: state.title, revision: state.revision, updatedAt: state.updatedAt,
    diagrams: state.diagrams.map(({ versions, ...item }) => ({ ...item, versionCount: versions.length, versions: versions.map((v) => ({ at: v.at, source: v.source, title: v.title })) })),
    plan: state.plan, materials: state.materials, chat: state.chat,
  };
}
export type DiagramProjectPayload = ReturnType<typeof projectPayload>;

export async function listDiagramProjects(ownerId: string) {
  const rows = await prisma.project.findMany({ where: { ownerId, metadata: { path: ["kind"], equals: "diagram" } }, select: { projectId: true, metadata: true } });
  const states = rows.flatMap((row) => { try { return [readEnvelope(row.metadata, row.projectId)]; } catch { return []; } });
  return states.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((s) => ({ id: s.id, title: s.title, diagrams: s.diagrams.length, updatedAt: s.updatedAt }));
}

export async function createDiagramProject(ownerId: string, title: string, initial: Array<{ type: DiagramType; title: string; data: unknown }> = []) {
  const id = randomUUID();
  const now = nowIso();
  const state = blankEnvelope(id, title.trim().slice(0, 160) || "Proyek Diagram", now);
  // Diagram lama dari penyimpanan browser dipindah sekali ke proyek baru (U2).
  state.diagrams = initial.slice(0, MAX_DIAGRAMS).flatMap((item) => {
    const data = checkData(item.data);
    return data ? [{ id: randomUUID(), type: item.type, title: item.title.slice(0, 160) || "Diagram", data, source: "user" as const, updatedAt: now, versions: [] }] : [];
  });
  await prisma.project.create({ data: { projectId: id, ownerId, metadata: state as unknown as Prisma.InputJsonValue } });
  return projectPayload(state);
}

export async function readDiagramProject(ownerId: string, projectId: string) {
  const row = await prisma.project.findFirst({ where: { ownerId, projectId }, select: { metadata: true } });
  if (!row) throw new DiagramProjectError(404, "Proyek diagram tidak ditemukan.");
  return readEnvelope(row.metadata, projectId);
}

export async function getDiagramProject(ownerId: string, projectId: string) {
  return projectPayload(await readDiagramProject(ownerId, projectId));
}

export async function renameDiagramProject(ownerId: string, projectId: string, title: string) {
  return prisma.$transaction(async (tx) => projectPayload(await write(tx, ownerId, { ...await locked(tx, ownerId, projectId), title: title.trim().slice(0, 160) || "Proyek Diagram" })));
}

export async function deleteDiagramProject(ownerId: string, projectId: string) {
  await readDiagramProject(ownerId, projectId);
  await prisma.project.deleteMany({ where: { projectId, ownerId } });
}

function checkData(value: unknown): DiagramData | null {
  const parsed = diagramDataSchema.safeParse(value);
  if (!parsed.success || JSON.stringify(parsed.data).length > MAX_DIAGRAM_JSON) return null;
  return parsed.data as unknown as DiagramData;
}

export async function appendChatMessage(ownerId: string, projectId: string, message: Omit<DiagramChatMessage, "id" | "at">) {
  return prisma.$transaction(async (tx) => {
    const state = await locked(tx, ownerId, projectId);
    // Sambung ulang bisa mengantar run yang sama dua kali; satu run menjawab sekali.
    if (message.runId && state.chat.some((m) => m.runId === message.runId && m.role === message.role)) return projectPayload(state);
    const next = { ...message, id: randomUUID(), at: nowIso(), content: message.content.slice(0, MAX_CHAT_CONTENT) };
    return projectPayload(await write(tx, ownerId, { ...state, chat: [...state.chat, next].slice(-MAX_CHAT_MESSAGES) }, false));
  });
}

export async function addDiagramMaterial(ownerId: string, projectId: string, input: { fileId: string; title: string; fileName: string; kind: string }) {
  const file = await prisma.fileUpload.findFirst({ where: { id: input.fileId, ownerId }, select: { id: true } });
  if (!file) throw new DiagramProjectError(404, "File bahan tidak ditemukan.");
  return prisma.$transaction(async (tx) => {
    const state = await locked(tx, ownerId, projectId);
    if (state.materials.some((m) => m.fileId === input.fileId)) return projectPayload(state);
    if (state.materials.length >= MAX_DIAGRAM_MATERIALS) throw new DiagramProjectError(413, `Maksimum ${MAX_DIAGRAM_MATERIALS} bahan per proyek diagram.`);
    const material = { id: `m${randomUUID().replace(/-/g, "").slice(0, 8)}`, fileId: input.fileId, title: (input.title || input.fileName).slice(0, 200), fileName: input.fileName.slice(0, 200), kind: input.kind.slice(0, 40) };
    return projectPayload(await write(tx, ownerId, { ...state, materials: [...state.materials, material] }));
  });
}

export async function removeDiagramMaterial(ownerId: string, projectId: string, materialId: string) {
  return prisma.$transaction(async (tx) => {
    const state = await locked(tx, ownerId, projectId);
    return projectPayload(await write(tx, ownerId, { ...state, materials: state.materials.filter((m) => m.id !== materialId) }));
  });
}

/** Rencana daftar diagram dari AI (kartu rencana). Status tiap butir dihitung dari diagram yang sudah ada. */
export async function saveDiagramPlan(ownerId: string, projectId: string, runId: string, claimToken: string | undefined, input: DiagramPlanInput) {
  return prisma.$transaction(async (tx) => {
    await assertClaim(tx, ownerId, projectId, runId, claimToken);
    const state = await locked(tx, ownerId, projectId);
    const plan = planInputSchema.parse(input);
    const keys = new Set<string>();
    for (const item of plan.items) {
      if (keys.has(item.key)) return { error: `key rencana duplikat: ${item.key}` };
      keys.add(item.key);
    }
    await write(tx, ownerId, { ...state, plan: { ...plan, updatedAt: nowIso(), runId } });
    return { success: true, jumlah: plan.items.length };
  });
}

/** Simpan diagram hasil AI: baru, atau mengganti diagram yang ada (versi lama disimpan untuk dipulihkan). */
export async function writeAiDiagram(ownerId: string, projectId: string, runId: string, claimToken: string | undefined, input: {
  diagramId?: string; type: DiagramType; title: string; planKey?: string; data: DiagramData;
}) {
  return prisma.$transaction(async (tx) => {
    await assertClaim(tx, ownerId, projectId, runId, claimToken);
    const state = await locked(tx, ownerId, projectId);
    const now = nowIso();
    const existing = input.diagramId ? state.diagrams.find((d) => d.id === input.diagramId) : undefined;
    if (input.diagramId && !existing) return { error: `diagramId ${input.diagramId} tidak ada. Kosongkan diagramId untuk membuat diagram baru.` };
    if (existing && existing.type !== input.type) return { error: `Diagram ${existing.title} bertipe ${existing.type}; tipe tidak bisa diganti. Buat diagram baru tanpa diagramId.` };
    if (!existing && state.diagrams.length >= MAX_DIAGRAMS) return { error: `Proyek sudah berisi ${MAX_DIAGRAMS} diagram (batas). Minta pengguna menghapus diagram yang tidak dipakai.` };
    const item: DiagramItem = existing
      ? { ...existing, title: input.title, data: input.data, source: "ai", planKey: input.planKey ?? existing.planKey, updatedAt: now, versions: pushVersion(existing, now) }
      : { id: randomUUID(), type: input.type, title: input.title, data: input.data, source: "ai", planKey: input.planKey, updatedAt: now, versions: [] };
    const diagrams = existing ? state.diagrams.map((d) => (d.id === item.id ? item : d)) : [...state.diagrams, item];
    await write(tx, ownerId, { ...state, diagrams });
    return { success: true, diagramId: item.id, baru: !existing };
  });
}

/** Simpan hasil edit manual pengguna dari editor. */
export async function saveUserDiagram(ownerId: string, projectId: string, input: { diagramId?: string; type: string; title: string; data: unknown }) {
  if (!isDiagramType(input.type)) throw new DiagramProjectError(400, "Jenis diagram tidak dikenal.");
  const type = input.type;
  const data = checkData(input.data);
  if (!data) throw new DiagramProjectError(413, "Data diagram tidak valid atau terlalu besar.");
  const validation = validateDiagramData(data.nodes as DiagramNode[], data.edges as DiagramEdge[], type);
  if (data.nodes.length && !validation.ok) throw new DiagramProjectError(422, `Diagram belum valid: ${validation.errors.slice(0, 3).join(" ")}`);
  return prisma.$transaction(async (tx) => {
    const state = await locked(tx, ownerId, projectId);
    const now = nowIso();
    const title = input.title.trim().slice(0, 160) || "Diagram";
    const existing = input.diagramId ? state.diagrams.find((d) => d.id === input.diagramId) : undefined;
    if (input.diagramId && !existing) throw new DiagramProjectError(404, "Diagram tidak ditemukan.");
    if (!existing && state.diagrams.length >= MAX_DIAGRAMS) throw new DiagramProjectError(413, `Maksimum ${MAX_DIAGRAMS} diagram per proyek.`);
    // Edit manual berturut-turut tidak membuat versi baru tiap simpan otomatis; versi dibuat saat sumber berganti (AI → pengguna).
    const item: DiagramItem = existing
      ? { ...existing, type, title, data, source: "user", updatedAt: now, versions: existing.source === "ai" ? pushVersion(existing, now) : existing.versions }
      : { id: randomUUID(), type, title, data, source: "user", updatedAt: now, versions: [] };
    const diagrams = existing ? state.diagrams.map((d) => (d.id === item.id ? item : d)) : [...state.diagrams, item];
    return { diagramId: item.id, project: projectPayload(await write(tx, ownerId, { ...state, diagrams })) };
  });
}

export async function deleteDiagram(ownerId: string, projectId: string, diagramId: string) {
  return prisma.$transaction(async (tx) => {
    const state = await locked(tx, ownerId, projectId);
    return projectPayload(await write(tx, ownerId, { ...state, diagrams: state.diagrams.filter((d) => d.id !== diagramId) }));
  });
}

/** Pulihkan versi lama; versi yang sedang dipakai ikut masuk riwayat sehingga bisa dibatalkan. */
export async function restoreDiagramVersion(ownerId: string, projectId: string, diagramId: string, index: number) {
  return prisma.$transaction(async (tx) => {
    const state = await locked(tx, ownerId, projectId);
    const item = state.diagrams.find((d) => d.id === diagramId);
    const version = item?.versions[index];
    if (!item || !version) throw new DiagramProjectError(404, "Versi diagram tidak ditemukan.");
    const now = nowIso();
    const rest = item.versions.filter((_, i) => i !== index);
    const restored: DiagramItem = { ...item, title: version.title, data: version.data, source: version.source, updatedAt: now, versions: pushVersion({ ...item, versions: rest }, now) };
    return projectPayload(await write(tx, ownerId, { ...state, diagrams: state.diagrams.map((d) => (d.id === diagramId ? restored : d)) }));
  });
}
