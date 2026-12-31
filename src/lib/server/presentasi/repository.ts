import { profileLogoFileId } from "@/lib/server/profile";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { deckSchema, slideSchema, type PresentationDeck, type PresentationSlide, type PresentationTheme } from "@/lib/presentation/model";
import { assertRevision, enforceAiDeck, generateSchema, reviseSchema, chatTurnSchema, nextEnvelope, PresentationError, projectPayload, readEnvelope, planInputSchema, MAX_CHAT_CONTENT, MAX_CHAT_MESSAGES, MAX_CHAT_SLIDES, MAX_PRESENTATION_MATERIALS, MAX_SOURCE_FIGURES, type PresentationChatMessage, type PresentationEnvelope, type PresentationPlanInput, type RunOperation } from "./state";
import { declinesAiImages, type AiImagePreference } from "@/lib/presentation/ai-images";
import { IMAGE_LAYOUTS, withoutArt } from "@/lib/presentation/image-layout";
import { checkSlideVisual, settleVisuals, visualFixMessage } from "@/lib/presentation/visual-check";
import { fitArtLayouts, releasedArtNote, releaseInvalidArt, validatePresentationArt } from "./art";
import { STYLE_EXAMPLES } from "@/lib/presentation/design";
import { deckDesignSchema, type DeckDesign } from "@/lib/presentation/model";
import { saveUpload } from "@/lib/storage/upload";
import { svgToPngServer } from "@/lib/server/laporan/svg-raster";
import { stripDashes } from "@/lib/ai/client";
import { extractMaterialImages, LOGO_MARKER } from "./material-images";
import { documentFigures, keepFiguresWhole, logoFileIds, placeApprovedFigures } from "./figures";

type Transaction = Prisma.TransactionClient;

/** Files the user already attached; the AI may place these on slides without a paid image job. */
const attachedArt = (state: PresentationEnvelope, extra: readonly (string | null)[] = []) => new Set([
  ...extra.filter((id): id is string => Boolean(id)),
  ...(state.source?.figures ?? []).map((item) => item.fileId),
  ...(state.materials ?? []).flatMap((item) => [item.fileId, ...(item.images ?? []).map((image) => image.fileId)]),
]);

/** Logo kampus dari halaman Profil (file milik pengguna), atau null. Tidak pernah menggagalkan alur presentasi. */
async function profileLogo(ownerId: string): Promise<string | null> {
  return profileLogoFileId(ownerId).catch((error) => {
    console.warn("[presentasi] logo profil tidak tersedia:", error);
    return null;
  });
}

/** Logo candidate found in the attached documents (first one wins). */
export function detectedLogo(state: PresentationEnvelope): string | undefined {
  return logoFileIds(state)[0];
}

async function lockedProject(tx: Transaction, ownerId: string, projectId: string) {
  // Owner predicate belongs in the lock query, not only in an earlier lookup.
  const rows = await tx.$queryRaw<Array<{ metadata: unknown }>>`
    SELECT metadata FROM projects WHERE project_id = ${projectId} AND owner_id = ${ownerId} FOR UPDATE
  `;
  if (!rows.length) throw new PresentationError(404, "Presentasi tidak ditemukan.");
  return readEnvelope(rows[0].metadata, projectId);
}

async function writeProject(tx: Transaction, ownerId: string, state: PresentationEnvelope) {
  await tx.project.updateMany({
    where: { projectId: state.deck.id, ownerId },
    data: { metadata: state as unknown as Prisma.InputJsonValue },
  });
  return projectPayload(state);
}

export async function listPresentations(ownerId: string) {
  const rows = await prisma.project.findMany({
    where: { ownerId, metadata: { path: ["kind"], equals: "presentation" } },
    select: { projectId: true, metadata: true },
  });
  // One unreadable row must not hide the whole library.
  const states = rows.flatMap((row) => { try { return [readEnvelope(row.metadata, row.projectId)]; } catch { return []; } });
  return states.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((state) => ({ id: state.deck.id, title: state.deck.title, revision: state.revision, updatedAt: state.updatedAt }));
}

/** Template awal proyek baru sebelum AI atau pengguna memilih; tampilan baru (kit), bukan renderer lama. */
const BLANK_TEMPLATE_ID = "seminar-minimal";

/**
 * Deck kosong untuk proyek baru: satu sampul berjudul proyek. Editor menampilkan keadaan "belum ada slide"
 * sampai AI menghasilkan deck pertama, jadi slide demo lama tidak pernah terlihat atau ikut diunduh.
 */
export function blankDeck(title: string, theme: PresentationTheme = "editorial"): PresentationDeck {
  const template = STYLE_EXAMPLES.find((style) => style.id === BLANK_TEMPLATE_ID) ?? STYLE_EXAMPLES[0];
  return deckSchema.parse({
    id: randomUUID(), title: title.trim().slice(0, 120) || "Presentasi baru", theme,
    design: { ...template.design, seed: Math.floor(Math.random() * 1_000_000) },
    slides: [{ id: randomUUID(), title: title.trim().slice(0, 120) || "Presentasi baru", eyebrow: "", body: [], notes: "", source: "", layout: "cover", locked: false }],
  });
}

export async function createPresentation(ownerId: string, theme: PresentationTheme) {
  // Content comes from the chat; the blank cover only keeps the deck valid until the first AI result.
  const deck = blankDeck("Presentasi baru", theme);
  const state: PresentationEnvelope = { kind: "presentation", schemaVersion: 1, revision: 1, updatedAt: new Date().toISOString(), deck, history: [] };
  await prisma.project.create({ data: { projectId: deck.id, ownerId, metadata: state as unknown as Prisma.InputJsonValue } });
  return projectPayload(state);
}

export async function getPresentation(ownerId: string, projectId: string) {
  const row = await prisma.project.findFirst({ where: { ownerId, projectId }, select: { metadata: true } });
  if (!row) throw new PresentationError(404, "Presentasi tidak ditemukan.");
  return projectPayload(readEnvelope(row.metadata, projectId));
}

export async function snapshotPresentation(ownerId: string, projectId: string, baseRevision: number, forGeneration = false) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    assertRevision(state, baseRevision);
    if (forGeneration && state.proposal) throw new PresentationError(409, "Terima atau buang proposal yang ada sebelum meminta perubahan AI baru.");
    return projectPayload(state);
  });
}

export async function savePresentation(ownerId: string, projectId: string, baseRevision: number, deck: PresentationDeck) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    assertRevision(state, baseRevision);
    await validatePresentationArt(ownerId, projectId, deck, state.deck, tx, "manual");
    return writeProject(tx, ownerId, nextEnvelope(state, deck));
  });
}

export async function restorePresentation(ownerId: string, projectId: string, baseRevision: number, revision: number) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    assertRevision(state, baseRevision);
    const snapshot = state.history.find((item) => item.revision === revision);
    if (!snapshot) throw new PresentationError(404, "Riwayat revisi tidak ditemukan (tersimpan maksimum lima).");
    await validatePresentationArt(ownerId, projectId, snapshot.deck, snapshot.deck, tx);
    return writeProject(tx, ownerId, nextEnvelope(state, snapshot.deck));
  });
}

export async function resolvePresentationProposal(ownerId: string, projectId: string, baseRevision: number, action: "accept" | "discard", runId: string) {
  const ownLogo = action === "accept" ? await profileLogo(ownerId) : null;
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    assertRevision(state, baseRevision);
    if (!state.proposal) throw new PresentationError(409, "Proposal tidak ditemukan atau sudah diproses.");
    if (state.proposal.runId !== runId) throw new PresentationError(409, "Proposal sudah berubah. Muat ulang pratinjau sebelum melanjutkan.");
    if (action === "accept") {
      assertRevision(state, state.proposal.baseRevision);
      await validatePresentationArt(ownerId, projectId, state.proposal.deck, state.deck, tx, "generated", attachedArt(state, [ownLogo]));
      return writeProject(tx, ownerId, nextEnvelope(state, state.proposal.deck));
    }
    const { proposal, ...current } = state;
    void proposal;
    return writeProject(tx, ownerId, current);
  });
}

export async function deletePresentation(ownerId: string, projectId: string) {
  await prisma.$transaction(async (tx) => {
    await lockedProject(tx, ownerId, projectId);
    await tx.project.deleteMany({ where: { ownerId, projectId } });
    await tx.agentRun.updateMany({
      where: { ownerId, kind: "presentasi", sessionId: projectId, status: { in: ["queued", "running", "paused"] } },
      data: { status: "cancelled", control: "cancel", finishedAt: new Date() },
    });
  });
}

export async function importReportText(ownerId: string, projectId: string, baseRevision: number, sessionId: string) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    assertRevision(state, baseRevision);
    const report = await tx.reportSession.findFirst({ where: { id: sessionId, ownerId }, select: { draft: true } });
    if (!report) throw new PresentationError(404, "Laporan tidak ditemukan.");
    if (!report.draft?.trim()) throw new PresentationError(409, "Laporan belum mempunyai draft.");
    if (report.draft.length > 40000) throw new PresentationError(413, "Draft melebihi 40.000 karakter. Tempel bagian yang relevan sebagai bahan.");
    return report.draft;
  });
}

// ---------------------------------------------------------------------------
// Conversation state. These writes keep `revision` untouched: it is the deck conflict token.
// ---------------------------------------------------------------------------

const nowIso = () => new Date().toISOString();
function trimChat(messages: PresentationChatMessage[]) {
  return messages.slice(-MAX_CHAT_MESSAGES).map((message) => ({ ...message, content: message.content.slice(0, MAX_CHAT_CONTENT) }));
}

/** Gambar AI dimatikan: usulan yang belum dibuat dibuang, gambar yang sudah jadi tidak disentuh. */
function withoutAiImages(state: PresentationEnvelope): PresentationEnvelope {
  return { ...state, aiImages: "off", ...(state.plan?.images ? { plan: { ...state.plan, images: state.plan.images.filter((image) => image.jobId) } } : {}) };
}

export async function setAiImagePreference(ownerId: string, projectId: string, aiImages: AiImagePreference) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    return writeProject(tx, ownerId, aiImages === "off" ? withoutAiImages(state) : { ...state, aiImages });
  });
}

export async function appendChatMessage(ownerId: string, projectId: string, message: Omit<PresentationChatMessage, "id" | "at"> & { id?: string }) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    const messages = state.chat?.messages ?? [];
    // A reconnect can deliver the same finished run twice; one run answers once.
    if (message.runId && messages.some((item) => item.runId === message.runId && item.role === message.role)) return projectPayload(state);
    const next = { ...message, id: message.id ?? crypto.randomUUID(), at: nowIso(), content: message.content.slice(0, MAX_CHAT_CONTENT) };
    const declined = message.role === "user" && declinesAiImages(message.content);
    return writeProject(tx, ownerId, { ...(declined ? withoutAiImages(state) : state), chat: { messages: trimChat([...messages, next]) } });
  });
}

export async function readPresentationState(ownerId: string, projectId: string) {
  const row = await prisma.project.findFirst({ where: { ownerId, projectId }, select: { metadata: true } });
  if (!row) throw new PresentationError(404, "Presentasi tidak ditemukan.");
  return readEnvelope(row.metadata, projectId);
}

/** Saves the plan and the chosen look. A stale run cannot overwrite a newer plan. */
export async function savePresentationPlan(ownerId: string, projectId: string, runId: string, claimToken: string, input: PresentationPlanInput) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    const runs = await tx.$queryRaw<Array<{ status: string; control: string | null; lockToken: string | null }>>`
      SELECT status, control, lock_token AS "lockToken" FROM agent_runs
      WHERE id = ${runId} AND owner_id = ${ownerId} AND kind = 'presentasi' AND session_id = ${projectId} FOR UPDATE
    `;
    const run = runs[0];
    if (!run) throw new PresentationError(404, "Run tidak ditemukan.");
    if (!claimToken || run.lockToken !== claimToken) throw new PresentationError(409, "Klaim worker sudah berubah. Rencana worker lama ditolak.");
    if (run.status !== "running" || run.control) throw new PresentationError(409, "Run telah dijeda atau dihentikan.");
    const { aiImages: declined, ...parsed } = planInputSchema.parse(input);
    const aiImages = declined ?? state.aiImages;
    // Gambar dari dokumen/laporan hanya masuk slide bila pengguna setuju; AI wajib menanyakannya dulu.
    const figures = documentFigures(state);
    // Jawaban pengguna dari giliran sebelumnya tetap berlaku bila rencana ditulis ulang tanpa figures.
    const approved = parsed.figures ?? state.plan?.figures?.filter((fileId) => figures.some((figure) => figure.fileId === fileId));
    if (figures.length && approved === undefined) {
      return { error: `Ada ${figures.length} gambar dari dokumen/laporan pengguna (lihat "Gambar dari dokumen" di status). Tanyakan dulu lewat askUser apakah ingin dimasukkan ke slide (sebut judul gambarnya), lalu panggil setPlan lagi dengan figures berisi fileId yang disetujui, atau figures: [] bila pengguna tidak mau.` };
    }
    const unknown = (parsed.figures ?? []).filter((fileId) => !figures.some((figure) => figure.fileId === fileId));
    if (unknown.length) return { error: `figures hanya boleh berisi fileId dari "Gambar dari dokumen". Tidak dikenal: ${unknown.slice(0, 5).join(", ")}.` };
    // A re-plan keeps the link to images the user already approved for the same suggestion.
    const images = (aiImages === "off" ? state.plan?.images?.filter((image) => image.jobId) : parsed.images)?.map((image) => {
      const known = state.plan?.images?.find((item) => item.slide === image.slide && item.prompt === image.prompt && item.role === image.role);
      return known?.jobId ? { ...image, slideId: known.slideId, jobId: known.jobId } : image;
    });
    const { images: _suggested, ...rest } = parsed;
    void _suggested;
    await writeProject(tx, ownerId, { ...state, ...(aiImages ? { aiImages } : {}), plan: { ...rest, ...(images?.length ? { images } : {}), ...(approved ? { figures: approved } : {}), updatedAt: nowIso(), runId } });
    return { success: true, slides: parsed.slides.length, density: parsed.density, ...(approved?.length ? { gambarDokumen: `${approved.length} gambar dokumen disetujui; pasang tiap gambar di slide yang membahasnya (layout figure, art.role cutout).` } : {}) };
  });
}

/** Registers uploaded files as readable materials. Ownership is checked against the upload row. */
export async function addPresentationMaterial(ownerId: string, projectId: string, input: { fileId: string; title: string; fileName: string; kind: string }) {
  const file = await prisma.fileUpload.findFirst({ where: { id: input.fileId, ownerId }, select: { id: true } });
  if (!file) throw new PresentationError(404, "File bahan tidak ditemukan.");
  // Embedded pictures (logo on the cover) become usable slide images; failures never block the material.
  const images = await extractMaterialImages(ownerId, input.fileId, input.fileName).catch(() => []);
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    const materials = state.materials ?? [];
    if (materials.some((item) => item.fileId === input.fileId)) return projectPayload(state);
    if (materials.length >= MAX_PRESENTATION_MATERIALS) throw new PresentationError(413, `Maksimum ${MAX_PRESENTATION_MATERIALS} bahan per presentasi.`);
    const id = `m${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
    return writeProject(tx, ownerId, { ...state, materials: [...materials, { id, fileId: input.fileId, title: input.title.slice(0, 200) || input.fileName.slice(0, 200), fileName: input.fileName.slice(0, 200), kind: input.kind.slice(0, 40), ...(images.length ? { images: images.map((image) => ({ ...image, title: image.title.slice(0, 200) })) } : {}) }] });
  });
}

export async function removePresentationMaterial(ownerId: string, projectId: string, materialId: string) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    return writeProject(tx, ownerId, { ...state, materials: (state.materials ?? []).filter((item) => item.id !== materialId) });
  });
}

/** Remembers which slide and job an approved image suggestion became, so the result can be placed later. */
export async function recordPlanImageJob(ownerId: string, projectId: string, index: number, slideId: string, jobId: string) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    const images = state.plan?.images;
    if (!state.plan || !images?.[index]) return projectPayload(state);
    const next = images.map((image, i) => i === index ? { ...image, slideId, jobId } : image);
    return writeProject(tx, ownerId, { ...state, plan: { ...state.plan, images: next } });
  });
}

/**
 * Server-side placement of a finished plan image (owner decision 2026-11-09, poin G 2026-11-11): the picture goes onto
 * its slide even when the editor is closed or busy. Only slides that are still empty and unlocked are touched.
 * The deck is updated in place (same revision) so an open editor with unsaved edits does not get a revision conflict;
 * the editor re-applies the same picture locally when it sees the finished job.
 */
export async function placeFinishedPlanImage(ownerId: string, projectId: string, jobId: string, fileId: string) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    const image = state.plan?.images?.find((item) => item.jobId === jobId);
    if (!image) return false;
    const slide = state.deck.slides.find((item) => item.id === image.slideId);
    if (!slide || slide.art || slide.locked) return false;
    const deck: PresentationDeck = {
      ...state.deck,
      slides: state.deck.slides.map((item) => item.id === slide.id
        ? { ...item, art: { fileId, role: image.role, alt: image.prompt.slice(0, 300) }, adjustments: (item.adjustments || []).filter((entry) => entry.target !== "art") }
        : item),
    };
    await validatePresentationArt(ownerId, projectId, deck, state.deck, tx);
    await writeProject(tx, ownerId, { ...state, deck, updatedAt: new Date().toISOString() });
    return true;
  });
}

/** Per-deck identity: a style example adjusted by the AI's colors, with a fresh seed so every generate differs. */
export function planDesign(state: PresentationEnvelope, seed = Math.floor(Math.random() * 1_000_000)): DeckDesign | undefined {
  const plan = state.plan;
  if (!plan || (!plan.templateId && !plan.design)) return undefined;
  const base = STYLE_EXAMPLES.find((style) => style.id === plan.templateId) ?? STYLE_EXAMPLES[0];
  const candidate = { ...base.design, ...plan.design, seed };
  const parsed = deckDesignSchema.safeParse(candidate);
  return parsed.success ? parsed.data : { ...base.design, seed };
}

const MAX_REPORT_DIAGRAMS = 8;

/** Approved report diagrams become owned PNG files so slides and the PPTX can show them. */
async function rasterizeReportDiagrams(ownerId: string, plan: Record<string, unknown>) {
  const diagrams = (Array.isArray(plan.diagrams) ? plan.diagrams : []).flatMap((item) => {
    const diagram = item as { svg?: unknown; title?: unknown; status?: unknown };
    return typeof diagram.svg === "string" && diagram.svg.length < 2_000_000 && diagram.status === "approved"
      ? [{ svg: diagram.svg, title: typeof diagram.title === "string" ? diagram.title.slice(0, 200) : "Diagram laporan" }] : [];
  }).slice(0, MAX_REPORT_DIAGRAMS);
  const figures: { fileId: string; title: string }[] = [];
  for (const diagram of diagrams) {
    try {
      const png = Buffer.from(await svgToPngServer(diagram.svg));
      if (png.length > 4 * 1024 * 1024) continue;
      const saved = await saveUpload({ ownerId, buffer: png, originalName: `${diagram.title.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 60) || "diagram"}.png`, mime: "image/png" });
      figures.push({ fileId: saved.id, title: `Diagram: ${diagram.title}` });
    } catch { /* A diagram that cannot be drawn is skipped; the text report still links. */ }
  }
  return figures;
}

async function buildReportSource(ownerId: string, sessionId: string) {
  const report = await prisma.reportSession.findFirst({ where: { id: sessionId, ownerId }, select: { id: true, title: true, draft: true, plan: true, materials: true } });
  if (!report) throw new PresentationError(404, "Laporan tidak ditemukan.");
  if (!report.draft?.trim()) throw new PresentationError(409, "Laporan belum mempunyai draft. Selesaikan laporan sebelum membuat presentasi.");
  const plan = report.plan && typeof report.plan === "object" && !Array.isArray(report.plan) ? report.plan as { figures?: unknown; diagrams?: unknown } : {};
  const candidates = (Array.isArray(plan.figures) ? plan.figures : []).flatMap((item) => {
    const figure = item as { fileId?: unknown; title?: unknown };
    return typeof figure.fileId === "string" && figure.fileId && figure.fileId.length <= 100 && !/[:/\\?#]/u.test(figure.fileId)
      ? [{ fileId: figure.fileId, title: typeof figure.title === "string" ? figure.title.slice(0, 200) : "Gambar laporan" }] : [];
  }).slice(0, 20);
  const owned = candidates.length ? await prisma.fileUpload.findMany({ where: { ownerId, id: { in: candidates.map((item) => item.fileId) } }, select: { id: true } }) : [];
  const ownedIds = new Set(owned.map((item) => item.id));
  const diagrams = await rasterizeReportDiagrams(ownerId, plan as Record<string, unknown>);
  // Logo, diagrams, flowcharts and screenshots embedded in the documents (or code ZIP) the user uploaded to Laporan.
  const documents = (Array.isArray(report.materials) ? report.materials : []).flatMap((item) => {
    const material = item as { fileId?: unknown; fileName?: unknown };
    return typeof material.fileId === "string" && typeof material.fileName === "string" && /\.(docx|pptx|pdf|zip)$/i.test(material.fileName) ? [{ fileId: material.fileId, fileName: material.fileName }] : [];
  }).slice(0, 3);
  const embedded: { fileId: string; title: string }[] = [];
  for (const document of documents) {
    const images = await extractMaterialImages(ownerId, document.fileId, document.fileName).catch(() => []);
    embedded.push(...images.map((image) => ({ fileId: image.fileId, title: image.title.slice(0, 200) })));
  }
  return { kind: "report" as const, sessionId: report.id, linkedAt: nowIso(), title: (report.title ?? "Laporan").slice(0, 200), draftChars: report.draft.length, figures: [...embedded.filter((item) => item.title.includes(LOGO_MARKER)), ...candidates.filter((item) => ownedIds.has(item.fileId)), ...diagrams, ...embedded.filter((item) => !item.title.includes(LOGO_MARKER))].filter((item, i, all) => all.findIndex((other) => other.fileId === item.fileId) === i).slice(0, MAX_SOURCE_FIGURES) };
}

/**
 * Links a report session. The text itself is not copied: the AI reads it page by page at run time,
 * so reports of any length stay usable. Only owned report sessions can be linked.
 */
export async function linkReportSession(ownerId: string, projectId: string, sessionId: string) {
  const source = await buildReportSource(ownerId, sessionId);
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    return writeProject(tx, ownerId, { ...state, source });
  });
}

/** One step for the "Buat presentasi" button in Laporan: validate the report first, so no orphan project is left. */
export async function createPresentationFromReport(ownerId: string, sessionId: string) {
  const source = await buildReportSource(ownerId, sessionId);
  const deck = blankDeck(source.title || "Presentasi baru");
  const state: PresentationEnvelope = { kind: "presentation", schemaVersion: 1, revision: 1, updatedAt: nowIso(), deck, history: [], source };
  await prisma.project.create({ data: { projectId: deck.id, ownerId, metadata: state as unknown as Prisma.InputJsonValue } });
  return projectPayload(state);
}

/** Paged, bounded read of the linked report for the AI. Ownership is rechecked on every call. */
export async function readLinkedReport(ownerId: string, projectId: string, part: "outline" | "draft", offset: number, limit: number) {
  const state = await readPresentationState(ownerId, projectId);
  if (!state.source) throw new PresentationError(404, "Presentasi ini belum tertaut ke laporan.");
  const report = await prisma.reportSession.findFirst({ where: { id: state.source.sessionId, ownerId }, select: { draft: true, plan: true, brief: true } });
  if (!report) throw new PresentationError(404, "Laporan sumber sudah dihapus.");
  if (part === "outline") return { part, brief: report.brief ?? null, outline: (report.plan as { outline?: unknown } | null)?.outline ?? [], totalKarakterDraft: report.draft?.length ?? 0 };
  const draft = report.draft ?? "";
  const start = Math.max(0, Math.floor(offset));
  const size = Math.min(Math.max(Math.floor(limit), 500), 10_000);
  return { part, totalKarakter: draft.length, offset: start, isi: draft.slice(start, start + size), adaLanjutan: start + size < draft.length };
}

// ---------------------------------------------------------------------------
// Chat deck draft. One model reply cannot write a whole deck inside one server step,
// so the AI writes a few slides per step into the run, then finishes the deck.
// ---------------------------------------------------------------------------

export const MAX_DRAFT_BATCH = 4;
const draftSchema = z.object({ title: z.string().trim().max(120).optional(), slides: z.array(slideSchema).max(MAX_CHAT_SLIDES) }).strict();
export type DeckDraft = z.infer<typeof draftSchema>;

export function readRunDraft(meta: unknown): DeckDraft {
  const value = meta && typeof meta === "object" && !Array.isArray(meta) ? (meta as Record<string, unknown>).draft : undefined;
  const parsed = draftSchema.safeParse(value);
  return parsed.success ? parsed.data : { slides: [] };
}

/** Adds or replaces slides (by id) in the run's draft. Existing slides can be kept verbatim by id. */
export async function appendDraftSlides(ownerId: string, projectId: string, runId: string, claimToken: string, input: { title?: unknown; slides?: unknown; keepSlideIds?: unknown; reset?: unknown }) {
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    const runs = await tx.$queryRaw<Array<{ meta: unknown; status: string; control: string | null; lockToken: string | null }>>`
      SELECT meta, status, control, lock_token AS "lockToken" FROM agent_runs
      WHERE id = ${runId} AND owner_id = ${ownerId} AND kind = 'presentasi' AND session_id = ${projectId} FOR UPDATE
    `;
    const run = runs[0];
    if (!run) throw new PresentationError(404, "Run tidak ditemukan.");
    if (!claimToken || run.lockToken !== claimToken) throw new PresentationError(409, "Klaim worker sudah berubah. Draft worker lama ditolak.");
    if (run.status !== "running" || run.control) throw new PresentationError(409, "Run telah dijeda atau dihentikan.");
    const meta = z.record(z.string(), z.unknown()).parse(run.meta);
    if (typeof meta.proposedRevision === "number" || typeof meta.committedRevision === "number") return { error: "Deck sudah disimpan pada percakapan ini. Jangan menulis slide lagi." };

    const keepIds = Array.isArray(input.keepSlideIds) ? input.keepSlideIds.filter((id): id is string => typeof id === "string") : [];
    const incoming = Array.isArray(input.slides) ? input.slides : [];
    if (!keepIds.length && !incoming.length) return { error: "Kirim minimal satu slide di slides atau keepSlideIds." };
    if (incoming.length > MAX_DRAFT_BATCH) return { error: `Maksimum ${MAX_DRAFT_BATCH} slide baru per panggilan. Pecah menjadi beberapa panggilan writeSlides.` };

    const additions: PresentationSlide[] = [];
    for (const id of keepIds) {
      const existing = state.deck.slides.find((slide) => slide.id === id);
      if (!existing) return { error: `Slide ${id} tidak ada di deck saat ini, jadi tidak bisa dipertahankan.` };
      additions.push(existing);
    }
    for (const [index, raw] of incoming.entries()) {
      const parsed = slideSchema.safeParse(raw);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return { error: `Slide baru ke-${index + 1} ditolak: ${issue?.path.join(".") || "slide"} ${issue?.message ?? "tidak valid"}. Perbaiki lalu kirim ulang slide itu.` };
      }
      const locked = state.deck.slides.find((slide) => slide.id === parsed.data.id && slide.locked);
      additions.push(locked ?? parsed.data);
    }

    const draft = input.reset === true ? { slides: [] as PresentationSlide[] } : readRunDraft(meta);
    const slides = [...draft.slides];
    for (const slide of additions) {
      const at = slides.findIndex((item) => item.id === slide.id);
      if (at >= 0) slides[at] = slide; else slides.push(slide);
    }
    // Id gambar diperiksa saat slide ditulis, supaya AI bisa memperbaiki slide itu saja sebelum menyerahkan deck.
    const incomingIds = new Set(additions.map((slide) => slide.id));
    const checked = await releaseInvalidArt(ownerId, projectId, { slides, design: undefined }, state.deck, tx, attachedArt(state));
    const released = checked.released.filter((item) => incomingIds.has(slides[item.slide - 1].id));
    for (const item of released) slides[item.slide - 1] = checked.slides[item.slide - 1];
    if (slides.length > MAX_CHAT_SLIDES) return { error: `Deck maksimum ${MAX_CHAT_SLIDES} slide. Kurangi jumlah slide.` };
    const title = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, 120) : draft.title;
    const next: DeckDraft = { ...(title ? { title } : {}), slides };
    await tx.agentRun.updateMany({
      where: { id: runId, ownerId, kind: "presentasi", sessionId: projectId, lockToken: claimToken },
      data: { meta: { ...meta, draft: next } as Prisma.InputJsonValue },
    });
    return { success: true, totalSlides: slides.length, urutan: slides.map((slide, i) => `${i + 1}. ${slide.title}`),
      ...(released.length ? { peringatanGambar: `Slide tersimpan tanpa gambar: ${releasedArtNote(released)}. Bila perlu gambar, kirim ulang slide itu saja (id sama) dengan fileId dari daftar 'Gambar dari dokumen' atau 'Gambar tersedia'.` } : {}) };
  });
}

/** Turns the run's draft into the review proposal through the same fenced commit as commit_deck. */
export async function finishDraftDeck(ownerId: string, projectId: string, runId: string, claimToken: string, evidenceText: string) {
  const row = await prisma.agentRun.findFirst({ where: { id: runId, ownerId, kind: "presentasi", sessionId: projectId }, select: { meta: true } });
  if (!row) throw new PresentationError(404, "Run tidak ditemukan.");
  const draft = readRunDraft(row.meta);
  if (!draft.slides.length) return { success: false, error: "Draft masih kosong. Tulis slide dengan writeSlides terlebih dahulu." };
  const state = await readPresentationState(ownerId, projectId);
  // Gambar dokumen yang disetujui pengguna pasti masuk deck: yang belum dipasang AI ditambahkan sebagai slide figure.
  const placed = placeApprovedFigures(draft.slides, state.plan?.figures ?? [], documentFigures(state));
  const deck = { ...state.deck, title: draft.title || state.deck.title, slides: placed.slides };
  const result = await commitPresentationRun(ownerId, projectId, runId, deck, claimToken, evidenceText);
  if (!result.success || (!placed.added.length && !placed.skipped.length)) return result;
  return {
    ...result,
    ...(placed.added.length ? { gambarDitambahkan: `Server menambahkan ${placed.added.length} slide gambar yang disetujui pengguna: ${placed.added.join("; ")}.` } : {}),
    ...(placed.skipped.length ? { gambarTidakMuat: `Batas ${MAX_CHAT_SLIDES} slide atau 12 gambar per presentasi tercapai, gambar ini belum masuk: ${placed.skipped.join("; ")}. Sampaikan ke pengguna.` } : {}),
  };
}

/** Batas permintaan perbaikan tampilan ke AI; setelah itu deck diserahkan dengan catatan (sama dengan aturan audit K17). */
const MAX_VISUAL_ROUNDS = 2;

export async function commitPresentationRun(ownerId: string, projectId: string, runId: string, output: unknown, claimToken: string, evidenceText = "") {
  const ownLogo = await profileLogo(ownerId);
  return prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    const runs = await tx.$queryRaw<Array<{ meta: unknown; status: string; control: string | null; lockToken: string | null }>>`
      SELECT meta, status, control, lock_token AS "lockToken" FROM agent_runs
      WHERE id = ${runId} AND owner_id = ${ownerId} AND kind = 'presentasi' AND session_id = ${projectId} FOR UPDATE
    `;
    const run = runs[0];
    if (!run) throw new PresentationError(404, "Run tidak ditemukan.");
    if (!claimToken || run.lockToken !== claimToken) throw new PresentationError(409, "Klaim worker sudah berubah. Hasil worker lama ditolak.");
    const meta = z.record(z.string(), z.unknown()).parse(run.meta);
    // Receipt survives acceptance/discard and history eviction; replay never restages.
    if (typeof meta.proposedRevision === "number") return { success: true, revision: meta.proposedRevision, alreadyCommitted: true, staged: true };
    if (typeof meta.committedRevision === "number") return { success: true, revision: meta.committedRevision, alreadyCommitted: true };
    if (run.status !== "running" || run.control) throw new PresentationError(409, "Run telah dijeda atau dihentikan.");
    const operation = parseRunOperation(meta);
    assertRevision(state, operation.baseRevision);
    if (state.proposal) throw new PresentationError(409, "Terima atau buang proposal yang ada sebelum meminta perubahan AI baru.");
    const candidate = operation.operation === "revise"
      ? { ...state.deck, slides: state.deck.slides.map((slide) => slide.id === operation.slideId ? slideSchema.parse(output) : slide) }
      : output;
    let deck = enforceAiDeck(state.deck, candidate, operation, evidenceText);
    // Em/en dash are an AI hallmark: never stored in slide text (source stays an exact quote).
    deck = { ...deck, title: stripDashes(deck.title), slides: deck.slides.map((slide) => slide.locked ? slide : { ...slide, title: stripDashes(slide.title), eyebrow: slide.eyebrow ? stripDashes(slide.eyebrow) : slide.eyebrow, body: slide.body.map((item) => stripDashes(item)), notes: slide.notes ? stripDashes(slide.notes) : slide.notes }) };
    // The look is applied by the server from the plan, never taken from model-written deck fields.
    const locked = state.deck.slides.some((slide) => slide.locked);
    // Desain rencana hanya diterapkan bila rencana ditulis run ini atau proyek masih baru: template yang diganti
    // pengguna lewat galeri tidak dikembalikan oleh revisi chat berikutnya, dan dekorasi tidak diacak ulang tiap revisi.
    const planIsCurrent = (state.revision === 1 && !state.history.length) || state.plan?.runId === runId;
    deck = { ...deck, design: operation.operation === "chat" && !locked && planIsCurrent ? planDesign(state) ?? state.deck.design : state.deck.design };
    // Gambar dokumen (diagram, flowchart, tangkapan layar) tampil utuh, tidak dipotong bingkai foto.
    if (operation.operation !== "revise") deck = { ...deck, slides: keepFiguresWhole(deck.slides, new Set(documentFigures(state).map((figure) => figure.fileId))) };
    // Animasi deck (K23 dikoreksi 2026-11-15): hanya bila pengguna memintanya lewat plan; tanpa jawaban tetap tanpa animasi.
    if (operation.operation === "chat" && !locked) {
      const animation = state.plan?.animation ?? state.deck.animation;
      deck = { ...deck };
      if (animation && animation !== "none") deck.animation = animation;
      else delete deck.animation;
      // Model tidak boleh memasang animasi per slide sendiri; pilihan per slide milik pengguna (slide lama) dipertahankan.
      deck.slides = deck.slides.map((slide) => {
        if (slide.locked || !slide.visual?.motion) return slide;
        if (state.deck.slides.find((item) => item.id === slide.id)?.visual?.motion === slide.visual.motion) return slide;
        return { ...slide, visual: { motif: slide.visual.motif, background: slide.visual.background } };
      });
    }
    // Gambar yang dihapus AI tidak boleh meninggalkan bingkai foto kosong.
    deck = { ...deck, slides: deck.slides.map((slide) => !slide.locked && !slide.art && IMAGE_LAYOUTS.has(slide.layout) && state.deck.slides.find((item) => item.id === slide.id)?.art ? withoutArt(slide) : slide) };
    // Logo hanya tampil kecil lewat design.logo; sebagai gambar slide logo membesar memenuhi sampul.
    const logos = new Set([...logoFileIds(state), ...(ownLogo ? [ownLogo] : [])]);
    deck = { ...deck, slides: deck.slides.map((slide) => slide.art && logos.has(slide.art.fileId) && !slide.locked && (operation.operation !== "revise" || slide.id === operation.slideId) ? withoutArt(slide) : slide) };
    // The campus logo from the attached document is used even when the AI did not pick it; otherwise the profile logo.
    const logo = detectedLogo(state) ?? ownLogo ?? undefined;
    if (deck.design && !deck.design.logo && logo) deck = { ...deck, design: { ...deck.design, logo } };
    if (!deck.design) delete deck.design;
    // Satu id gambar yang salah hanya melepas gambar di slide itu; slide lain tetap tersimpan.
    const allowed = attachedArt(state, [ownLogo]);
    const { slides, design, released } = await releaseInvalidArt(ownerId, projectId, deck, state.deck, tx, allowed);
    deck = { ...deck, slides: await fitArtLayouts(ownerId, slides, state.deck), ...(design ? { design } : {}) };
    let plan = state.plan;
    // Pemeriksaan visual: hanya slide yang diubah AI, kecuali tampilannya berganti sehingga semua slide disusun ulang.
    const revise = operation.operation === "revise";
    const sameLook = JSON.stringify([deck.design, deck.theme, deck.palette, deck.artDirection]) === JSON.stringify([state.deck.design, state.deck.theme, state.deck.palette, state.deck.artDirection]);
    const untouched = new Set(state.deck.slides.map((slide) => JSON.stringify(slide)));
    const numbered = deck.slides;
    const settled = settleVisuals(deck, MAX_CHAT_SLIDES, (slide) => (revise || sameLook) && untouched.has(JSON.stringify(slide)), { split: !revise, fixable: !revise || operation.preserve !== "design" });
    const visualRounds = typeof meta.visualRounds === "number" ? meta.visualRounds : 0;
    // Posisi yang diatur pengguna dan diminta tetap: masalah yang sudah ada sebelum revisi bukan urusan AI.
    if (revise && operation.preserve === "design") {
      const known = new Set(checkSlideVisual(state.deck, state.deck.slides.findIndex((slide) => slide.id === operation.slideId)).map((issue) => issue.message));
      settled.remaining = settled.remaining.filter((issue) => !known.has(issue.message));
    }
    if (settled.remaining.length && visualRounds < MAX_VISUAL_ROUNDS) {
      await tx.agentRun.updateMany({ where: { id: runId, ownerId, kind: "presentasi", sessionId: projectId }, data: { meta: { ...meta, visualRounds: visualRounds + 1 } as Prisma.InputJsonValue } });
      return { success: false, visualRejected: true, error: visualFixMessage(settled.slides, settled.remaining) };
    }
    if (settled.slides.some((slide, i) => slide !== numbered[i])) {
      deck = { ...deck, slides: settled.slides };
      // Usulan gambar memakai nomor slide; ikat ke id sebelum nomor bergeser karena slide dipecah.
      if (plan?.images && settled.slides.length !== numbered.length) plan = { ...plan, images: plan.images.map((image) => image.jobId || !numbered[image.slide - 1] ? image : { ...image, slideId: numbered[image.slide - 1].id }) };
    }
    await validatePresentationArt(ownerId, projectId, deck, state.deck, tx, "generated", allowed);
    const proposedRevision = state.revision + 1;
    await writeProject(tx, ownerId, { ...state, ...(plan ? { plan } : {}), proposal: { runId, baseRevision: state.revision, deck } });
    await tx.agentRun.updateMany({
      where: { id: runId, ownerId, kind: "presentasi", sessionId: projectId },
      data: { meta: { ...meta, proposedRevision, baseRevision: state.revision } as Prisma.InputJsonValue },
    });
    return { success: true, revision: proposedRevision, alreadyCommitted: false, staged: true,
      ...(settled.remaining.length ? { catatanVisual: `Diserahkan setelah ${MAX_VISUAL_ROUNDS} kali perbaikan, tetapi masih ada masalah tampilan: ${settled.remaining.map((issue) => `slide ${settled.slides.findIndex((slide) => slide.id === issue.slideId) + 1}: ${issue.message}`).join(" ").slice(0, 900)} Sampaikan ke pengguna apa adanya.` } : {}),
      ...(released.length ? { gambarDilepas: `Deck tersimpan, tetapi gambar dilepas dari ${releasedArtNote(released)}. Sampaikan ke pengguna. Jangan menulis ulang slide lain.` } : {}) };
  });
}

export function parseRunOperation(meta: Record<string, unknown>): RunOperation {
  // Field yang ditulis server ke meta run (tanda terima, draft, putaran audit) bukan bagian operasi.
  // 2026-11-30: deckAuditRound/deckAuditNote dulu tidak dibuang, sehingga skema strict menolak meta setelah audit
  // pertama meminta perbaikan; system prompt, finishDeck, dan onFinish gagal dan run berakhir "Layanan AI belum dapat…".
  const { operation, committedRevision: _receipt, proposedRevision: _proposalReceipt, draft: _draft, deckAuditRound: _round, deckAuditNote: _note, deckAuditHash: _hash, deckAuditReminded: _reminded, visualRounds: _visual, ...input } = meta;
  void _receipt;
  void _proposalReceipt;
  void _draft;
  void _round;
  void _note;
  void _hash;
  void _reminded;
  void _visual;
  if (operation === "generate") return { operation, ...generateSchema.parse(input) };
  if (operation === "revise") return { operation, ...reviseSchema.parse(input) };
  if (operation === "chat") return { operation, ...chatTurnSchema.parse(input) };
  throw new PresentationError(400, "Jenis operasi presentasi tidak valid.");
}

/** Adds a cover illustration suggestion when the AI plan has none, so every accepted deck gets a real cover picture. */
export async function ensureCoverPlanImage(ownerId: string, projectId: string) {
  await prisma.$transaction(async (tx) => {
    const state = await lockedProject(tx, ownerId, projectId);
    const plan = state.plan;
    const images = plan?.images ?? [];
    if (!plan || images.some((image) => image.slide === 1) || images.length >= 8 || state.deck.slides[0]?.art) return;
    const colors = state.deck.design ? ` Warna dominan #${state.deck.design.primary} dengan aksen #${state.deck.design.accent}.` : "";
    const prompt = `Ilustrasi pembuka yang kuat untuk presentasi berjudul "${state.deck.title}". Tujuan presentasi: ${plan.goal}. Tampilkan objek atau suasana nyata yang paling mewakili topik, komposisi lega dengan satu fokus.${colors}`.slice(0, 2000);
    await writeProject(tx, ownerId, { ...state, plan: { ...plan, images: [{ slide: 1, prompt, role: "hero" as const }, ...images] } });
  });
}

/** Deck audit rounds already spent in this run (stored in the run meta, written only by the server). */
export async function readDeckAuditRound(ownerId: string, projectId: string, runId: string) {
  const row = await prisma.agentRun.findFirst({ where: { id: runId, ownerId, kind: "presentasi", sessionId: projectId }, select: { meta: true } });
  const meta = row?.meta && typeof row.meta === "object" && !Array.isArray(row.meta) ? row.meta as Record<string, unknown> : {};
  const slides = readRunDraft(meta).slides;
  return {
    round: typeof meta.deckAuditRound === "number" ? meta.deckAuditRound : 0,
    slides,
    meta,
    /** Draft sama persis dengan yang terakhir diaudit: AI memanggil finishDeck lagi tanpa memperbaiki slide. */
    unchanged: typeof meta.deckAuditHash === "string" && meta.deckAuditHash === deckDraftHash(slides),
    note: typeof meta.deckAuditNote === "string" ? meta.deckAuditNote : "",
  };
}

export function deckDraftHash(slides: readonly PresentationSlide[]) {
  return createHash("sha256").update(JSON.stringify(slides)).digest("hex").slice(0, 32);
}

export async function saveDeckAuditRound(ownerId: string, projectId: string, runId: string, meta: Record<string, unknown>, round: number, note: string, slides: readonly PresentationSlide[] = []) {
  await prisma.agentRun.updateMany({
    where: { id: runId, ownerId, kind: "presentasi", sessionId: projectId, status: "running" },
    data: { meta: { ...meta, deckAuditRound: round, deckAuditNote: note.slice(0, 1000), deckAuditHash: deckDraftHash(slides) } as Prisma.InputJsonValue },
  });
}
