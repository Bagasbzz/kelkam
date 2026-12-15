/**
 * Ekspor DOCX laporan di server: draft markdown sesi + diagram (SVG → PNG via
 * resvg) + ilustrasi (image job selesai) → file DOCX tersimpan sebagai
 * FileUpload milik user, diunduh lewat /api/files/[fileId]. Dipakai untuk
 * mengirim tautan unduhan langsung di chat saat job selesai / setelah revisi.
 */
import { Packer } from "docx";
import { expandSplitFigures, figurePlaceholders, normalizeFigureKey, reconcileFigurePlaceholders, type FigureAsset, type FigureOutlineSection } from "@/lib/report/figure-placeholders";
import { prisma } from "@/lib/db/prisma";
import { listImageJobs } from "@/lib/server/image-jobs";
import { readUpload, saveUpload } from "@/lib/storage/upload";
import { buildDocxDocument, docxFileName, DOCX_PRESETS, parseFormatRules, presetForDocumentType } from "@/utils/markdown-docx-exporter";
import { svgToPngServer } from "./svg-raster";
import sharp from "sharp";
import { applyProfileDefaults, loadProfileContext, loadProfileLogo } from "@/lib/server/profile";
import { normalizeReportIntent, type ReportIntent } from "@/lib/report/report-intent";
import { isDiagramType, type DiagramEdge, type DiagramNode } from "@/lib/types/diagram";
import { renderDiagramForPrint } from "@/lib/uml/print";
import { resolveLaneWidth } from "@/lib/uml/theme";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** SVG siap cetak per diagram: dipecah bila teks terlalu kecil di A4; tanpa data diagram → SVG tersimpan. */
export function printSvgsFor(diagram: SessionDocxInput["diagrams"][number]): string[] {
  const data = diagram.diagramData;
  const type = diagram.type;
  if (!data || !Array.isArray(data.nodes) || !data.nodes.length || !type || !isDiagramType(type)) return diagram.svg ? [diagram.svg] : [];
  const nodes = data.nodes as DiagramNode[];
  const lanes = data.meta?.lanes?.length ? data.meta.lanes : [];
  const laneWidth = lanes.length ? resolveLaneWidth(nodes, lanes, data.meta?.laneWidth) : undefined;
  return renderDiagramForPrint({ nodes, edges: (data.edges ?? []) as DiagramEdge[], lanes, laneWidth }, type).parts.map((part) => part.svg);
}


export interface SessionDocxInput {
  sessionId: string;
  ownerId: string;
  title: string;
  draft: string;
  preset?: keyof typeof DOCX_PRESETS;
  outline?: FigureOutlineSection[];
  brief: {
    documentType?: string; course?: string; institution?: string; formatRules?: string;
    studentName?: string; studentId?: string; lecturer?: string; program?: string; faculty?: string;
    intent?: ReportIntent;
  };
  diagrams: {
    title: string; status?: "planned" | "approved" | "failed"; svg?: string; caption?: string; purpose?: string; sectionId?: string;
    /** Jenis dan data diagram: dipakai aturan cetak untuk memecah diagram besar menjadi beberapa gambar. */
    type?: string;
    diagramData?: { nodes?: unknown[]; edges?: unknown[]; meta?: { lanes?: string[]; laneWidth?: number } };
  }[];
  /** Gambar dari bahan user (PNG tersimpan sebagai FileUpload milik owner). */
  figures?: { title: string; fileId?: string; caption?: string; sectionId?: string }[];
}

export interface SessionDocxResult {
  url: string;
  name: string;
  size: number;
  /** Ilustrasi yang masih diproses saat ekspor (belum ikut di file). */
  pendingFigures: number;
  /** Placeholder gambar yang tidak punya sumber gambar. */
  missingImages: number;
  missingImageTitles: string[];
  pendingFigureTitles: string[];
}

export async function exportSessionDocx(input: SessionDocxInput): Promise<SessionDocxResult> {
  const intent = normalizeReportIntent(input.brief.intent);
  // Ekspor sebagian (tanpa sampul/BAB) hanya untuk mode non-laporan atau bagian tertentu yang diminta.
  // Target kata saja ("sekitar 600 kata") tetap laporan utuh: sampul, logo, dan penomoran BAB dipertahankan.
  const scoped = intent.outputMode !== "full_report" || intent.scope.requestedSections.length > 0;
  const omitAssets = intent.diagrams === "omit" || intent.outputMode === "citations_only";
  const diagrams = omitAssets ? [] : input.diagrams;
  const figures = omitAssets ? [] : input.figures || [];
  const images: Record<string, Uint8Array> = Object.create(null);
  const [user, imageJobs] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.ownerId }, select: { name: true } }),
    (omitAssets ? Promise.resolve([]) : listImageJobs(input.ownerId, { sessionId: input.sessionId, limit: 50 })).catch((error) => {
      console.warn("[laporan] gagal memuat ilustrasi saat ekspor:", error);
      return [];
    }),
  ]);

  // Jobs are newest-first. Resolve sequentially so duplicate titles never race.
  for (const job of imageJobs.filter((job) => job.status === "done" && job.fileId && job.title)) {
    const key = normalizeFigureKey(job.title);
    if (images[key]) continue;
    const bytes = await readUpload(job.fileId!, input.ownerId).catch(() => null);
    if (bytes) images[key] = new Uint8Array(bytes);
  }
  const uploaded = new Set<string>();
  for (const f of figures.filter((f) => f.fileId && f.title)) {
    const key = normalizeFigureKey(f.title);
    if (uploaded.has(key)) continue;
    const bytes = await readUpload(f.fileId!, input.ownerId).catch(() => null);
    if (bytes) { images[key] = new Uint8Array(bytes); uploaded.add(key); }
  }
  // Rasterisasi berurutan: WASM single-thread, hindari lonjakan memori.
  // Aturan cetak (U3): diagram yang terlalu kecil saat dicetak dipecah menjadi beberapa gambar "(bagian n dari m)".
  const rasterized = new Set<string>();
  const splitTitles = new Map<string, string[]>();
  for (const diagram of diagrams) {
    const key = normalizeFigureKey(diagram.title);
    if (!diagram.svg || !key || diagram.status !== "approved" || rasterized.has(key)) continue;
    try {
      const parts = printSvgsFor(diagram);
      if (parts.length > 1) {
        const titles = parts.map((_, i) => `${diagram.title} (bagian ${i + 1} dari ${parts.length})`);
        for (let i = 0; i < parts.length; i += 1) images[normalizeFigureKey(titles[i])] = await svgToPngServer(parts[i]);
        splitTitles.set(key, titles);
      } else {
        images[key] = await svgToPngServer(parts[0] ?? diagram.svg);
      }
      rasterized.add(key);
    } catch (error) {
      console.warn("[laporan] rasterisasi diagram gagal:", diagram.title, error instanceof Error ? error.message : error);
    }
  }

  const assets: FigureAsset[] = [
    ...diagrams.map((diagram) => ({ ...diagram, caption: diagram.caption || diagram.purpose })),
    ...figures,
    ...imageJobs.filter((job) => job.title).map((job) => ({ title: job.title })),
  ].map((asset) => ({ ...asset, available: Boolean(images[normalizeFigureKey(asset.title)]) || splitTitles.has(normalizeFigureKey(asset.title)) }));
  const figureTitles = [...assets.map((asset) => asset.title), ...[...splitTitles.values()].flat()];
  const lines = input.draft.replace(/\r/g, "").split("\n");
  if (omitAssets) {
    for (const figure of figurePlaceholders(input.draft)) lines[figure.line] = figure.trailing;
  }
  const sourceDraft = omitAssets ? lines.join("\n") : input.draft;
  const { markdown: reconciled, insertedTitles } = reconcileFigurePlaceholders(sourceDraft, assets, input.outline);
  const draft = expandSplitFigures(reconciled, assets.map((asset) => asset.title), splitTitles);
  const pending = new Map(imageJobs.filter((job) => (job.status === "queued" || job.status === "running") && job.title && !images[normalizeFigureKey(job.title)])
    .map((job) => [normalizeFigureKey(job.title), job.title]));
  const missing = new Map(figurePlaceholders(draft, figureTitles)
    .filter((figure) => !images[figure.key] && !pending.has(figure.key))
    .map((figure) => [figure.key, figure.title]));
  // Also report failed/unreadable planned assets even when their marker was lost.
  for (const asset of assets) {
    const key = normalizeFigureKey(asset.title);
    if (key && !images[key] && !splitTitles.has(key) && !pending.has(key)) missing.set(key, asset.title);
  }
  const missingImageTitles = [...missing.values()];
  const pendingFigureTitles = [...pending.values()];
  const missingImages = missingImageTitles.length;
  const pendingFigures = pendingFigureTitles.length;
  if (insertedTitles.length) console.info("[laporan] penanda gambar dipulihkan saat ekspor:", insertedTitles);
  if (missingImages || pendingFigures) console.warn("[laporan] gambar belum disertakan:", { missingImageTitles, pendingFigureTitles });

  // Profil mengisi data sampul yang kosong di brief (sesi lama dibuat sebelum profil ada) dan logo kampus.
  const { profile } = scoped ? { profile: null } : await loadProfileContext(input.ownerId);
  const brief = applyProfileDefaults(input.brief, profile);
  const coverLogo = scoped || !profile ? null : await coverLogoFromProfile(input.ownerId, profile);
  const subtitle = input.brief.documentType ? `${input.brief.documentType}${input.brief.course ? ` ${input.brief.course}` : ""}` : undefined;
  // Preset dari jenis dokumen, lalu ditimpa ketentuan format kampus yang ditulis user.
  const preset = DOCX_PRESETS[input.preset ?? (scoped ? "ringkas" : presetForDocumentType(input.brief.documentType))].profile;
  const rules = parseFormatRules(input.brief.formatRules);
  const doc = buildDocxDocument(draft, {
    profile: {
      ...preset,
      ...rules,
      margin: { ...preset.margin, ...rules.margin },
      ...(scoped ? { includeToc: false } : {}),
      cover: scoped ? null : {
        title: input.title,
        subtitle,
        author: brief.studentName || user?.name || undefined,
        studentId: brief.studentId,
        lecturer: brief.lecturer,
        program: brief.program,
        faculty: brief.faculty,
        institution: brief.institution || undefined,
        year: String(new Date().getFullYear()),
        logo: coverLogo,
      },
    },
    images,
    figureTitles,
    outputMode: intent.outputMode,
    numberChapters: !scoped,
  });
  const buffer = await Packer.toBuffer(doc);
  const name = docxFileName(input.title);
  const saved = await saveUpload({ ownerId: input.ownerId, buffer, originalName: name, mime: DOCX_MIME });
  return { url: `/api/files/${saved.id}`, name, size: buffer.length, pendingFigures, missingImages, missingImageTitles, pendingFigureTitles };
}

/** Logo profil sebagai PNG untuk sampul (maks 600 px sisi terpanjang), atau null bila tidak ada/gagal. */
async function coverLogoFromProfile(ownerId: string, profile: Parameters<typeof loadProfileLogo>[1]) {
  try {
    const logo = await loadProfileLogo(ownerId, profile);
    if (!logo) return null;
    const { data, info } = await sharp(logo.bytes).resize(600, 600, { fit: "inside", withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
    return { data: new Uint8Array(data), width: info.width, height: info.height };
  } catch (error) {
    console.warn("[laporan] logo profil gagal dipasang di sampul:", error);
    return null;
  }
}
