/** Klien API proyek Diagram (U2). Tipe dari server diimpor sebagai tipe saja. */
import { authenticatedFetch } from "@/components/AuthProvider";
import type { DiagramProjectPayload } from "@/lib/server/diagram/repository";
import type { DiagramType } from "@/lib/types/diagram";

export type DiagramProject = DiagramProjectPayload;
export type DiagramTab = DiagramProject["diagrams"][number];
export interface DiagramProjectSummary { id: string; title: string; diagrams: number; updatedAt: string }
export interface DiagramDataInput { nodes: unknown[]; edges: unknown[]; lanes: string[]; laneWidth?: number }

export const diagramRoot = (projectId: string) => `/api/diagram/${encodeURIComponent(projectId)}`;

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await authenticatedFetch(url, {
    method,
    cache: "no-store",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => null) as ({ success?: boolean; error?: string } & T) | null;
  if (!res.ok || !data?.success) throw new Error(data?.error || `Permintaan diagram gagal (HTTP ${res.status}).`);
  return data;
}

export const listDiagramProjects = async () => (await call<{ projects: DiagramProjectSummary[] }>("/api/diagram")).projects;
export const createDiagramProject = async (title: string, initial?: Array<{ type: DiagramType; title: string; data: DiagramDataInput }>) =>
  (await call<{ project: DiagramProject }>("/api/diagram", "POST", { title, ...(initial?.length ? { initial } : {}) })).project;
export const getDiagramProject = async (id: string) => (await call<{ project: DiagramProject }>(diagramRoot(id))).project;
export const renameDiagramProject = async (id: string, title: string) => (await call<{ project: DiagramProject }>(diagramRoot(id), "PATCH", { title })).project;
export const deleteDiagramProject = async (id: string) => { await call(diagramRoot(id), "DELETE", {}); };
export const saveDiagram = (id: string, input: { diagramId?: string; type: DiagramType; title: string; data: DiagramDataInput }) =>
  call<{ diagramId: string; project: DiagramProject }>(`${diagramRoot(id)}/diagrams`, "POST", input);
export const deleteDiagramTab = async (id: string, diagramId: string) => (await call<{ project: DiagramProject }>(`${diagramRoot(id)}/diagrams`, "DELETE", { diagramId })).project;
export const restoreDiagramVersion = async (id: string, diagramId: string, index: number) =>
  (await call<{ project: DiagramProject }>(`${diagramRoot(id)}/restore`, "POST", { diagramId, index })).project;
export const removeDiagramMaterial = async (id: string, materialId: string) =>
  (await call<{ project: DiagramProject }>(`${diagramRoot(id)}/materials`, "DELETE", { materialId })).project;

/** Unggah file ke ekstraktor bahan yang sama dengan Laporan/Presentasi, lalu daftarkan ke proyek. */
export async function addDiagramMaterial(id: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  const res = await authenticatedFetch("/api/context/extract", { method: "POST", body: form });
  const data = await res.json().catch(() => null) as { success?: boolean; error?: string; data?: { title: string; fileName: string; kind: string; fileId?: string } } | null;
  if (!res.ok || !data?.success || !data.data?.fileId) throw new Error(data?.error || `Gagal membaca ${file.name}.`);
  return (await call<{ project: DiagramProject }>(`${diagramRoot(id)}/materials`, "POST", {
    fileId: data.data.fileId,
    title: (data.data.title || file.name).slice(0, 200),
    fileName: (data.data.fileName || file.name).slice(0, 200),
    kind: (data.data.kind || "file").slice(0, 40),
  })).project;
}
