/**
 * Ekstraksi teks server-side yang reusable (PDF, DOCX, ZIP, teks biasa).
 * -----------------------------------------------------------------------------
 * Dipakai oleh:
 *   - /api/context/extract (bahan Studio/Laporan)
 *   - Admin AI Tugas (baca isi pengumpulan mahasiswa, termasuk ZIP)
 *
 * Keamanan (lihat OWASP):
 *   - ZIP bomb check (total uncompressed, ratio, jumlah entry)
 *   - Zip Slip: tolak path absolut / ".."
 *   - Skip folder berat (node_modules, .git, dist, ...) & file sensitif
 *   - Redaksi secret via redactSensitiveText
 *   - Timeout per parser (anti hang)
 * -----------------------------------------------------------------------------
 */

import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import path from "node:path";
import { ApiRequestError } from "@/lib/server/request-guards";
import { isSensitivePath, redactSensitiveText } from "@/lib/security/redact-secrets";
import { isOfficeMediaPath, loadBoundedArchive, readBoundedEntry, type ExpansionBudget } from "./bounded-archive";

export type ExtractKind = "note" | "guide" | "code";

export interface ZipFileEntry {
  path: string;
  size: number;
  ext: string;
}

export interface ZipManifest {
  totalEntries: number;
  readEntries: number;
  /** Frekuensi ekstensi, mis. { ".ts": 12, ".php": 3 } */
  extCounts: Record<string, number>;
  /** Framework / stack yang terdeteksi dari file penanda. */
  frameworks: string[];
  /** Daftar path (sudah difilter, maks 250). */
  tree: string[];
}

export interface ExtractResult {
  content: string;
  charCount: number;
  kind: ExtractKind;
  truncated: boolean;
  zipManifest?: ZipManifest;
  /** Jumlah halaman (PDF). */
  pdfPages?: number;
  /** PDF hampir tanpa teks: kemungkinan hasil scan, perlu dibaca sebagai gambar. */
  pdfScanned?: boolean;
}

export interface ExtractOptions {
  /** Batas karakter total output (default 60k). */
  maxChars?: number;
  /** Batas karakter per file di dalam ZIP (default 5k). */
  maxCharsPerZipFile?: number;
  /** Batas jumlah file teks yang dibaca dari ZIP (default 80, maks. 1.000). */
  maxZipFiles?: number;
  /** Baca dokumentasi proyek (README, *.md, *.txt, docs/) sebelum kode; dipakai saat seluruh proyek dibaca. */
  docsFirst?: boolean;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const TEXT_EXTENSIONS =
  /\.(txt|md|mdx|csv|tsv|json|jsonc|js|jsx|mjs|cjs|ts|tsx|mts|cts|php|py|ipynb|java|kt|kts|scala|groovy|gradle|go|rs|c|cc|cpp|hpp|h|cs|cshtml|razor|vb|rb|erb|dart|swift|m|mm|lua|pl|r|sql|prisma|graphql|gql|proto|html|htm|css|scss|sass|less|styl|xml|yml|yaml|toml|ini|cfg|conf|properties|log|sh|bash|zsh|ps1|bat|cmd|env\.example|blade\.php|twig|ejs|hbs|handlebars|njk|pug|jsp|vue|svelte|astro|tf)$/i;

/** File teks tanpa ekstensi yang umum di proyek web (Dockerfile, Makefile, .htaccess, ...). */
const TEXT_FILE_NAMES = /(^|\/)(Dockerfile|Makefile|Procfile|Gemfile|Rakefile|Jenkinsfile|\.htaccess|\.editorconfig|\.babelrc|\.eslintrc|\.prettierrc|\.npmrc|\.nvmrc|\.gitignore|\.dockerignore)$/i;

/** File yang bisa dibaca sebagai teks (dari ekstensi atau nama file). */
export function isTextLikePath(path: string) {
  return TEXT_EXTENSIONS.test(path) || TEXT_FILE_NAMES.test(path.replace(/\\/g, "/"));
}

/**
 * File "berisik": lockfile, bundle minified, source map. Tetap tampil di pohon
 * dan bisa dibaca bila diminta path-nya, tapi tidak menghabiskan jatah ringkasan.
 */
const NOISE_FILE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.lock|Cargo\.lock|poetry\.lock|Pipfile\.lock|Gemfile\.lock|go\.sum)$|\.(min\.(js|css)|map|chunk\.js|bundle\.js)$/i;

export const DEFAULT_MAX_CHARS = 60_000;
const DEFAULT_MAX_CHARS_PER_ZIP_FILE = 5_000;

/** Batas file terlihat (di luar node_modules/vendor/dll) agar proyek web besar tetap bisa dibaca. */
const MAX_ZIP_VISIBLE_ENTRIES = 8_000;
const MAX_ZIP_TREE = 400;
const MAX_ZIP_FILES_READ = 80;
const MAX_ZIP_ENTRY_BYTES = 2 * 1024 * 1024;
/** Batas satu file yang dibaca utuh lewat path (lebih longgar, hasil tetap dipotong maxChars). */
const MAX_ZIP_SINGLE_READ_BYTES = 8 * 1024 * 1024;
const MAX_ZIP_UNCOMPRESSED_BYTES = 24 * 1024 * 1024;
const MAX_ZIP_RATIO = 80;
const PARSER_TIMEOUT_MS = 30_000;
/** Di bawah ini per halaman dianggap PDF scan (tanpa layer teks). */
const PDF_SCAN_MIN_CHARS_PER_PAGE = 40;
const PDF_RENDER_MAX_PAGES = 6;
const PDF_RENDER_WIDTH = 1100;
/** ZIP di dalam ZIP: dibuka 1 level, entry-nya diberi prefix "inner.zip::". */
const NESTED_ZIP_SEPARATOR = "::";
const MAX_NESTED_ZIPS = 5;

/** File penanda → nama framework. Dipakai untuk ringkasan struktur ZIP. */
const FRAMEWORK_MARKERS: Array<[RegExp, string]> = [
  [/(^|\/)next\.config\.(js|mjs|ts)$/i, "Next.js"],
  [/(^|\/)artisan$/i, "Laravel"],
  [/(^|\/)composer\.json$/i, "PHP (Composer)"],
  [/(^|\/)package\.json$/i, "Node.js"],
  [/(^|\/)requirements\.txt$/i, "Python"],
  [/(^|\/)manage\.py$/i, "Django"],
  [/(^|\/)app\.py$/i, "Flask/Python"],
  [/(^|\/)pom\.xml$/i, "Java (Maven)"],
  [/(^|\/)build\.gradle(\.kts)?$/i, "Java/Kotlin (Gradle)"],
  [/(^|\/)pubspec\.yaml$/i, "Flutter/Dart"],
  [/(^|\/)go\.mod$/i, "Go"],
  [/(^|\/)Cargo\.toml$/i, "Rust"],
  [/\.csproj$/i, ".NET"],
  [/(^|\/)vite\.config\.(js|ts)$/i, "Vite"],
  [/(^|\/)angular\.json$/i, "Angular"],
  [/(^|\/)nuxt\.config\.(js|ts)$/i, "Nuxt"],
  [/(^|\/)docker-compose\.ya?ml$/i, "Docker Compose"],
  [/(^|\/)Dockerfile$/i, "Docker"],
  [/\.sql$/i, "SQL schema"],
  [/(^|\/)prisma\/schema\.prisma$/i, "Prisma"],
];

/** Prioritas file saat membaca ZIP: file penting dibaca lebih dulu. */
function filePriority(path: string): number {
  const lower = path.toLowerCase();
  if (NOISE_FILE.test(lower)) return 9;
  if (/(^|\/)readme(\.|$)/.test(lower)) return 0;
  if (/(^|\/)(package|composer)\.json$|(^|\/)(requirements\.txt|pyproject\.toml|pom\.xml|build\.gradle(\.kts)?|go\.mod|pubspec\.yaml)$/.test(lower)) return 1;
  if (/schema\.prisma$|\.sql$|(^|\/)(migrations?|database\/migrations)\//.test(lower)) return 2;
  // Entry point & routing framework web (Next.js app/pages, Laravel routes, Express, Django urls).
  if (/(^|\/)(routes?|controllers?|models?|services?|api|handlers?|middleware|urls\.py|views\.py)(\/|$)|(^|\/)(app|pages)\/.*(page|layout|route|index)\.(t|j)sx?$|(^|\/)(main|index|app|server)\.(t|j)sx?$|next\.config\.|vite\.config\.|nuxt\.config\./.test(lower)) return 3;
  if (/(^|\/)(tests?|__tests__|spec|e2e|cypress|stories)\//.test(lower) || /\.(test|spec|stories)\.[a-z]+$/.test(lower)) return 8;
  if (/(^|\/)(src|app|lib|components|resources\/views|hooks|store|utils)\//.test(lower)) return 4;
  if (/\.(md|txt)$/.test(lower)) return 6;
  if (/\.(json|yml|yaml|xml|css|scss|sass|less|log|csv|svg)$/.test(lower)) return 7;
  return 5;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Sanitasi + truncate: hapus null byte, redact secret, rapikan whitespace. */
export function sanitizeText(text: string, max: number): { text: string; truncated: boolean } {
  const cleaned = redactSensitiveText(text)
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  if (cleaned.length <= max) return { text: cleaned, truncated: false };
  return {
    text: `${cleaned.slice(0, max)}\n\n[Dipangkas otomatis: isi terlalu panjang.]`,
    truncated: true,
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs = PARSER_TIMEOUT_MS) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new ApiRequestError(408, "File membutuhkan waktu terlalu lama untuk dibaca.")),
      timeoutMs,
    );
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function isSafeArchivePath(path: string) {
  // Entry ZIP bertingkat "a.zip::b/c": tiap bagian harus aman.
  return path.split(NESTED_ZIP_SEPARATOR).every((segment) => {
    const normalized = segment.replace(/\\/g, "/");
    if (!normalized || normalized.startsWith("/") || /^[a-z]:\//i.test(normalized)) return false;
    return !normalized.split("/").some((part) => part === "..");
  });
}

function shouldIgnorePath(path: string) {
  const normalized = path.replace(/\\/g, "/");
  return (
    !isSafeArchivePath(normalized) ||
    isSensitivePath(normalized) ||
    /(^|\/)(node_modules|bower_components|jspm_packages|\.git|\.svn|\.hg|\.next|\.nuxt|\.svelte-kit|\.angular|\.turbo|\.vercel|\.output|\.cache|\.parcel-cache|\.gradle|\.dart_tool|\.pub-cache|dist|build|out|target|vendor|Pods|DerivedData|__pycache__|\.pytest_cache|\.mypy_cache|\.venv|venv|\.tox|\.idea|\.vscode|\.vs|coverage|bin\/(Debug|Release)|obj|storage\/framework|storage\/logs|public\/build|public\/hot)\//.test(normalized) ||
    /(^|\/)__MACOSX\//.test(normalized) ||
    /(^|\/)\.DS_Store$/.test(normalized)
  );
}

function declaredUncompressedSize(entry: unknown) {
  const size = Number((entry as { _data?: { uncompressedSize?: number } })?._data?.uncompressedSize || 0);
  return Number.isFinite(size) && size > 0 ? size : 0;
}

function extOf(path: string) {
  const m = /\.([a-z0-9]{1,8})$/i.exec(path);
  return m ? `.${m[1].toLowerCase()}` : "";
}

export function hasZipSignature(buffer: Buffer) {
  return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

export function hasPdfSignature(buffer: Buffer) {
  return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
}

/** Entry arsip yang sudah diratakan (ZIP dalam ZIP ikut dibuka 1 level). */
interface FlatEntry {
  name: string;
  declaredSize: number;
  text(): Promise<string>;
  bytes(maxBytes?: number): Promise<Buffer>;
}

/**
 * @param expansionLimit total byte yang boleh dibuka dari arsip ini. Teks memakai batas bawaan;
 *   pengambilan gambar memakai batas totalnya sendiri agar foto dokumentasi tidak berhenti di 24 MB.
 */
async function loadArchiveEntries(buffer: Buffer, expansionLimit = MAX_ZIP_UNCOMPRESSED_BYTES): Promise<FlatEntry[]> {
  const zip = await withTimeout(loadBoundedArchive(buffer));
  const budget: ExpansionBudget = { used: 0, limit: Math.max(expansionLimit, MAX_ZIP_UNCOMPRESSED_BYTES) };
  const wrap = (entry: import("jszip").JSZipObject, name: string): FlatEntry => ({
    name,
    declaredSize: declaredUncompressedSize(entry),
    text: async () => (await readBoundedEntry(entry, budget, MAX_ZIP_SINGLE_READ_BYTES, 8_000)).toString("utf8"),
    bytes: (maxBytes = MAX_ZIP_SINGLE_READ_BYTES) => readBoundedEntry(entry, budget, maxBytes),
  });
  const out: FlatEntry[] = [];
  const nested: Array<{ name: string; entry: import("jszip").JSZipObject }> = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    if (/\.zip$/i.test(entry.name) && !shouldIgnorePath(entry.name)) nested.push({ name: entry.name, entry });
    else out.push(wrap(entry, entry.name));
  }
  // ZIP di dalam ZIP (umum: mahasiswa zip ulang folder hasil download). Dibuka 1 level saja.
  for (const n of nested.slice(0, MAX_NESTED_ZIPS)) {
    if (declaredUncompressedSize(n.entry) > MAX_ZIP_UNCOMPRESSED_BYTES) continue;
    try {
      const buf = await readBoundedEntry(n.entry, budget, MAX_ZIP_UNCOMPRESSED_BYTES);
      if (!hasZipSignature(buf)) continue;
      const inner = await withTimeout(loadBoundedArchive(buf));
      let count = 0;
      for (const ie of Object.values(inner.files)) {
        if (ie.dir) continue;
        const nestedName = `${n.name}${NESTED_ZIP_SEPARATOR}${ie.name}`;
        // node_modules/vendor di ZIP dalam tidak dihitung ke batas jumlah file.
        if (shouldIgnorePath(nestedName)) continue;
        if (++count > MAX_ZIP_VISIBLE_ENTRIES) break;
        out.push(wrap(ie, nestedName));
      }
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 413) throw error;
      out.push({ name: `${n.name}${NESTED_ZIP_SEPARATOR}[gagal dibuka]`, declaredSize: 0, text: async () => "", bytes: async () => Buffer.alloc(0) });
    }
  }
  return out;
}

/** Cocokkan path yang diminta model dengan entry (persis, tanpa case, atau akhiran path). */
function findEntry(entries: FlatEntry[], requested: string): FlatEntry | undefined {
  const lower = requested.toLowerCase();
  return (
    entries.find((e) => e.name === requested) ??
    entries.find((e) => e.name.toLowerCase() === lower) ??
    entries.find((e) => e.name.toLowerCase().endsWith(`/${lower}`) || e.name.toLowerCase().endsWith(`${NESTED_ZIP_SEPARATOR}${lower}`))
  );
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

export async function extractDocx(buffer: Buffer, maxChars = DEFAULT_MAX_CHARS): Promise<ExtractResult> {
  if (!hasZipSignature(buffer)) throw new ApiRequestError(415, "File DOCX tidak valid.");
  const zip = await loadBoundedArchive(buffer, true);
  const JSZip = (await import("jszip")).default;
  const checked = new JSZip();
  const budget: ExpansionBudget = { used: 0, limit: MAX_ZIP_UNCOMPRESSED_BYTES };
  // Mammoth has its own unbounded ZIP reader. Feed it only verified STORE data,
  // never the original attacker-controlled compressed entries.
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    // Gambar tidak dibutuhkan untuk teks: diganti file kosong agar DOCX penuh foto tidak membebani memori.
    checked.file(entry.name, isOfficeMediaPath(entry.name) ? Buffer.alloc(0) : await readBoundedEntry(entry, budget));
  }
  const safeBuffer = await checked.generateAsync({ type: "nodebuffer", compression: "STORE" });
  // A worker needs a real filename, not the module ID emitted by the bundler.
  const runtimeRequire = createRequire(path.join(process.env.APPLICATION_NODE_MODULES || path.join(process.cwd(), "node_modules"), "package.json"));
  const mammothPath = runtimeRequire.resolve("mammoth");
  const raw = await new Promise<string>((resolve, reject) => {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      require(workerData.mammothPath).extractRawText({ buffer: Buffer.from(workerData.buffer) })
        .then(result => parentPort.postMessage(result.value))
        .catch(() => { throw new Error('File DOCX gagal dibaca.'); });
    `, { eval: true, workerData: { buffer: safeBuffer, mammothPath }, resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 } });
    const timer = setTimeout(() => finish(new ApiRequestError(408, "File membutuhkan waktu terlalu lama untuk dibaca.")), PARSER_TIMEOUT_MS);
    let settled = false;
    const finish = (error?: Error, value?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (error) reject(error);
      else resolve(value ?? "");
    };
    worker.once("message", (value: string) => finish(undefined, value));
    worker.once("error", (error) => finish(error));
    worker.once("exit", () => finish(new ApiRequestError(415, "File DOCX gagal dibaca.")));
  });
  const { text, truncated } = sanitizeText(raw, maxChars);
  return { content: text, charCount: text.length, kind: "guide", truncated };
}

export async function extractPdf(buffer: Buffer, maxChars = DEFAULT_MAX_CHARS): Promise<ExtractResult> {
  if (!hasPdfSignature(buffer)) throw new ApiRequestError(415, "File PDF tidak valid.");
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buffer), verbosity: 0 });
  try {
    const result = await withTimeout(parser.getText());
    // pdf-parse v2 menyisipkan pemisah "-- n of m --" antar halaman.
    const raw = (result.text || "").replace(/\n*-- \d+ of \d+ --\n*/g, "\n\n");
    const { text, truncated } = sanitizeText(raw, maxChars);
    const scanned = result.total > 0 && text.replace(/\s+/g, "").length < PDF_SCAN_MIN_CHARS_PER_PAGE * result.total;
    const content = scanned
      ? `${text}${text ? "\n\n" : ""}[PDF ${result.total} halaman tanpa layer teks (kemungkinan hasil scan). Gunakan tampilan halaman sebagai gambar untuk membacanya.]`
      : text;
    return { content, charCount: text.length, kind: "guide", truncated, pdfPages: result.total, pdfScanned: scanned };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

export interface PdfPageImage {
  page: number;
  width: number;
  height: number;
  /** PNG base64 (tanpa prefix data URL). */
  base64: string;
}

/**
 * Render halaman PDF ke PNG (untuk PDF hasil scan yang tidak punya layer teks).
 * Dipakai Admin AI supaya model vision bisa "membaca" halaman.
 */
export async function renderPdfPages(
  buffer: Buffer,
  options: { pages?: number[]; first?: number; maxPages?: number; desiredWidth?: number } = {},
): Promise<{ total: number; pages: PdfPageImage[] }> {
  if (!hasPdfSignature(buffer)) throw new ApiRequestError(415, "File PDF tidak valid.");
  const maxPages = Math.min(options.maxPages ?? PDF_RENDER_MAX_PAGES, PDF_RENDER_MAX_PAGES);
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buffer), verbosity: 0 });
  try {
    const partial = options.pages?.filter((p) => Number.isInteger(p) && p > 0).slice(0, maxPages);
    const shot = await withTimeout(
      parser.getScreenshot({
        ...(partial?.length ? { partial } : { first: Math.min(options.first ?? maxPages, maxPages) }),
        desiredWidth: options.desiredWidth ?? PDF_RENDER_WIDTH,
      }),
      60_000,
    );
    return {
      total: shot.total,
      pages: shot.pages.map((p) => ({ page: p.pageNumber, width: p.width, height: p.height, base64: Buffer.from(p.data).toString("base64") })),
    };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

/**
 * PPTX = ZIP berisi ppt/slides/slideN.xml. Ambil teks <a:t> per slide.
 * Format .ppt lama (binary) tidak didukung.
 */
export async function extractPptx(buffer: Buffer, maxChars = DEFAULT_MAX_CHARS): Promise<ExtractResult> {
  if (!hasZipSignature(buffer)) throw new ApiRequestError(415, "File PPTX tidak valid (format .ppt lama tidak didukung; simpan ulang sebagai .pptx).");
  const zip = await withTimeout(loadBoundedArchive(buffer, true));
  const budget: ExpansionBudget = { used: 0, limit: MAX_ZIP_UNCOMPRESSED_BYTES };
  const slides = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => Number(/slide(\d+)/i.exec(a)?.[1] ?? 0) - Number(/slide(\d+)/i.exec(b)?.[1] ?? 0));
  if (!slides.length) throw new ApiRequestError(415, "PPTX tidak berisi slide yang bisa dibaca.");

  const decode = (s: string) =>
    s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const chunks: string[] = [];
  let total = 0;
  for (const [i, name] of slides.entries()) {
    if (total >= maxChars) break;
    const xml = (await readBoundedEntry(zip.files[name], budget, MAX_ZIP_UNCOMPRESSED_BYTES, 8_000)).toString("utf8");
    // Paragraf <a:p> → baris; run <a:t> → teks.
    const paras = xml.split(/<\/a:p>/).map((p) =>
      [...p.matchAll(/<a:t[^>]*>([^<]*)<\/a:t>/g)].map((m) => decode(m[1])).join(""),
    ).filter((line) => line.trim());
    // Catatan presenter (opsional)
    const notesName = `ppt/notesSlides/notesSlide${i + 1}.xml`;
    let notes = "";
    if (zip.files[notesName]) {
      const nx = (await readBoundedEntry(zip.files[notesName], budget, MAX_ZIP_UNCOMPRESSED_BYTES, 5_000)).toString("utf8");
      notes = [...nx.matchAll(/<a:t[^>]*>([^<]*)<\/a:t>/g)].map((m) => decode(m[1])).join(" ").replace(/\s*\d+\s*$/, "").trim();
    }
    const block = `[Slide ${i + 1}]\n${paras.join("\n")}${notes ? `\n(Catatan: ${notes})` : ""}`;
    chunks.push(block);
    total += block.length;
  }
  const { text, truncated } = sanitizeText(chunks.join("\n\n"), maxChars);
  return { content: text, charCount: text.length, kind: "guide", truncated };
}

/** Decode entity XML dasar (OOXML). */
function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

/** Gabungan semua <t> di dalam satu fragmen XML (rich text punya beberapa run). */
function joinXmlText(fragment: string): string {
  return [...fragment.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => decodeXml(m[1])).join("");
}

const MAX_XLSX_SHEETS = 20;
const MAX_XLSX_ROWS_PER_SHEET = 2_000;

/**
 * XLSX = ZIP berisi xl/worksheets/sheetN.xml + xl/sharedStrings.xml.
 * Output per sheet: baris dipisah newline, sel dipisah " | " (mudah dibaca AI).
 * Format .xls lama (binary) tidak didukung.
 */
export async function extractXlsx(buffer: Buffer, maxChars = DEFAULT_MAX_CHARS): Promise<ExtractResult> {
  if (!hasZipSignature(buffer)) throw new ApiRequestError(415, "File XLSX tidak valid (format .xls lama tidak didukung; simpan ulang sebagai .xlsx atau CSV).");
  const zip = await withTimeout(loadBoundedArchive(buffer, true));
  const budget: ExpansionBudget = { used: 0, limit: MAX_ZIP_UNCOMPRESSED_BYTES };

  // Anti ZIP bomb: total ukuran XML yang akan dibaca dibatasi.
  const xmlFiles = Object.values(zip.files).filter((f) => !f.dir && /^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/i.test(f.name));
  const declaredTotal = xmlFiles.reduce((sum, f) => sum + declaredUncompressedSize(f), 0);
  if (declaredTotal > MAX_ZIP_UNCOMPRESSED_BYTES) throw new ApiRequestError(413, "Isi spreadsheet terlalu besar untuk dibaca.");

  const read = async (name: string) => (zip.files[name] ? (await readBoundedEntry(zip.files[name], budget, MAX_ZIP_UNCOMPRESSED_BYTES, 10_000)).toString("utf8") : "");

  const shared = [...(await read("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => joinXmlText(m[1]));
  const sheetNames = [...(await read("xl/workbook.xml")).matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => decodeXml(m[1]));
  const sheetFiles = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => Number(/sheet(\d+)/i.exec(a)?.[1] ?? 0) - Number(/sheet(\d+)/i.exec(b)?.[1] ?? 0))
    .slice(0, MAX_XLSX_SHEETS);
  if (!sheetFiles.length) throw new ApiRequestError(415, "XLSX tidak berisi sheet yang bisa dibaca.");

  const chunks: string[] = [];
  let total = 0;
  for (const [i, name] of sheetFiles.entries()) {
    if (total >= maxChars) break;
    const xml = await read(name);
    const lines: string[] = [];
    for (const row of [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].slice(0, MAX_XLSX_ROWS_PER_SHEET)) {
      const cells: string[] = [];
      for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cell[1];
        const inner = cell[2] ?? "";
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
        const value = /<v>([^<]*)<\/v>/.exec(inner)?.[1];
        let text = "";
        if (type === "s" && value !== undefined) text = shared[Number(value)] ?? "";
        else if (type === "inlineStr") text = joinXmlText(inner);
        else if (type === "b" && value !== undefined) text = value === "1" ? "TRUE" : "FALSE";
        else if (value !== undefined) text = decodeXml(value);
        cells.push(text.replace(/\s+/g, " ").trim());
      }
      // Buang sel kosong di ujung baris; lewati baris kosong.
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) lines.push(cells.join(" | "));
    }
    if (!lines.length) continue;
    const block = `[Sheet: ${sheetNames[i] || `Sheet${i + 1}`}]\n${lines.join("\n")}`;
    chunks.push(block);
    total += block.length;
  }
  const { text, truncated } = sanitizeText(chunks.join("\n\n"), maxChars);
  return { content: text, charCount: text.length, kind: "note", truncated };
}

/**
 * Baca SATU file di dalam ZIP (path persis), dipakai Admin AI untuk review
 * kode secara utuh. Mendukung file teks/kode, DOCX, PDF, PPTX di dalam ZIP.
 */
export async function readZipEntry(
  buffer: Buffer,
  entryPath: string,
  maxChars = 40_000,
): Promise<{ path: string; size: number; content: string; truncated: boolean }> {
  if (!hasZipSignature(buffer)) throw new ApiRequestError(415, "File ZIP tidak valid.");
  const normalized = entryPath.replace(/\\/g, "/").replace(/^\.?\//, "");
  if (shouldIgnorePath(normalized)) throw new ApiRequestError(400, "Path tidak diizinkan.");
  const entries = await loadArchiveEntries(buffer);
  const entry = findEntry(entries, normalized);
  if (!entry) throw new ApiRequestError(404, `File "${entryPath}" tidak ada di dalam ZIP.`);
  if (entry.declaredSize > MAX_ZIP_SINGLE_READ_BYTES) throw new ApiRequestError(413, "File di dalam ZIP terlalu besar.");

  const lower = entry.name.toLowerCase();
  if (/\.(docx|pdf|pptx|xlsx)$/.test(lower)) {
    const buf = await entry.bytes();
    const inner = lower.endsWith(".docx") ? await extractDocx(buf, maxChars)
      : lower.endsWith(".pdf") ? await extractPdf(buf, maxChars)
      : lower.endsWith(".xlsx") ? await extractXlsx(buf, maxChars)
      : await extractPptx(buf, maxChars);
    return { path: entry.name, size: buf.length, content: inner.content, truncated: inner.truncated };
  }
  if (IMAGE_EXTENSIONS.test(lower) || /\.(ico|woff2?|ttf|otf|eot|mp[34]|wav|ogg|webm|exe|dll|so|jar|class|wasm)$/.test(lower)) {
    throw new ApiRequestError(415, `"${entry.name}" adalah file biner (gambar/font/media), bukan teks. Gunakan tool gambar untuk melihat gambar.`);
  }
  const raw = await entry.text();
  const { text, truncated } = sanitizeText(raw, maxChars);
  return { path: entry.name, size: Buffer.byteLength(raw, "utf8"), content: text, truncated };
}

/**
 * Daftar file di ZIP (sudah difilter node_modules/vendor/dll), untuk menjelajah
 * proyek besar per folder. `filter` = folder / akhiran path / kata di path.
 */
export async function listZipEntries(
  buffer: Buffer,
  options: { filter?: string; offset?: number; limit?: number } = {},
): Promise<{ total: number; ignored: number; files: Array<{ path: string; size: number }> }> {
  if (!hasZipSignature(buffer)) throw new ApiRequestError(415, "File ZIP tidak valid.");
  const entries = await loadArchiveEntries(buffer);
  const visible = entries.filter((e) => !shouldIgnorePath(e.name));
  const f = options.filter?.replace(/\\/g, "/").replace(/^\.?\//, "").toLowerCase().trim();
  const matched = (f ? visible.filter((e) => matchesPathFilter(e.name, f) || e.name.toLowerCase().includes(f)) : visible)
    .sort((a, b) => a.name.localeCompare(b.name));
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.min(Math.max(options.limit ?? 300, 1), 1_000);
  return {
    total: matched.length,
    ignored: entries.length - visible.length,
    files: matched.slice(offset, offset + limit).map((e) => ({ path: e.name, size: e.declaredSize })),
  };
}

/** Ambil bytes mentah satu entry ZIP (mis. PDF untuk dirender). Mendukung ZIP bertingkat. */
export async function readZipEntryBytes(buffer: Buffer, entryPath: string): Promise<{ path: string; bytes: Buffer }> {
  if (!hasZipSignature(buffer)) throw new ApiRequestError(415, "File ZIP tidak valid.");
  const normalized = entryPath.replace(/\\/g, "/").replace(/^\.?\//, "");
  if (shouldIgnorePath(normalized)) throw new ApiRequestError(400, "Path tidak diizinkan.");
  const entry = findEntry(await loadArchiveEntries(buffer), normalized);
  if (!entry) throw new ApiRequestError(404, `File "${entryPath}" tidak ada di dalam ZIP.`);
  if (entry.declaredSize > MAX_ZIP_SINGLE_READ_BYTES) throw new ApiRequestError(413, "File di dalam ZIP terlalu besar.");
  return { path: entry.name, bytes: await entry.bytes() };
}

// ---------------------------------------------------------------------------
// Ekstraksi gambar (screenshot di laporan, foto, gambar di ZIP/DOCX/PPTX/PDF)
// ---------------------------------------------------------------------------

export interface ExtractedImage {
  /** Path asal, mis. "laporan.docx::word/media/image1.png" atau "laporan.pdf#hal3-img1.png". */
  path: string;
  mime: string;
  bytes: Buffer;
  width?: number;
  height?: number;
  /** Nomor halaman (khusus gambar dari PDF). */
  page?: number;
}

export interface ImageExtractOptions {
  /** Maksimal gambar yang dikumpulkan (default 60). */
  maxImages?: number;
  /** Batas total bytes semua gambar (default 80 MB). */
  maxTotalBytes?: number;
  /** Filter entry ZIP: nama file, akhiran path, atau folder. */
  pathFilter?: string;
  /** Maksimal halaman PDF yang dipindai (default 40). */
  maxPdfPages?: number;
}

export interface ImageExtractResult {
  images: ExtractedImage[];
  /** Catatan entry yang dilewati (terlalu besar, format tidak didukung, gagal dibuka). */
  skipped: string[];
  /** True kalau berhenti karena batas jumlah/ukuran. */
  truncated: boolean;
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp)$/i;
const MAX_IMAGE_ENTRY_BYTES = 15 * 1024 * 1024;
/** Gambar PDF lebih kecil dari ini (px) dianggap ikon/logo dan dilewati. */
const PDF_IMAGE_MIN_PX = 80;

/** Deteksi MIME gambar dari magic bytes (format yang didukung model vision). */
export function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer.toString("ascii", 1, 4) === "PNG") return "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.toString("ascii", 0, 4) === "GIF8") return "image/gif";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Ambil gambar yang tertanam di PDF (bukan render halaman). Hasil berupa PNG. */
async function extractPdfImages(buffer: Buffer, label: string, maxPages: number): Promise<ExtractedImage[]> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buffer), verbosity: 0 });
  try {
    const result = await withTimeout(
      parser.getImage({ first: maxPages, imageThreshold: PDF_IMAGE_MIN_PX, imageBuffer: true, imageDataUrl: false }),
      90_000,
    );
    const out: ExtractedImage[] = [];
    for (const page of result.pages) {
      page.images.forEach((img, i) => {
        if (!img.data?.length) return;
        out.push({
          path: `${label}#hal${page.pageNumber}-img${i + 1}.png`,
          mime: "image/png",
          bytes: Buffer.from(img.data),
          width: img.width,
          height: img.height,
          page: page.pageNumber,
        });
      });
    }
    return out;
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

/**
 * Urutan media DOCX menurut kemunculan pertama di word/document.xml (lewat r:embed → relationship).
 * null bila bukan DOCX. Gambar yang tidak dirujuk dokumen ditaruh di akhir oleh pemanggil.
 */
async function docxMediaOrder(entries: FlatEntry[]): Promise<Map<string, number> | null> {
  const doc = entries.find((e) => e.name === "word/document.xml");
  const rels = entries.find((e) => e.name === "word/_rels/document.xml.rels");
  if (!doc || !rels) return null;
  const targets = new Map<string, string>();
  for (const [tag] of (await rels.text()).matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(tag)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(tag)?.[1];
    if (id && target) targets.set(id, `word/${target.replace(/^\/?word\//, "").replace(/^\.\//, "")}`);
  }
  const order = new Map<string, number>();
  for (const match of (await doc.text()).matchAll(/r:(?:embed|link|id)="([^"]+)"/g)) {
    const target = targets.get(match[1]);
    if (target && !order.has(target)) order.set(target, order.size);
  }
  return order;
}

/** Cocokkan entry ZIP dengan filter path (persis, akhiran, atau folder). */
function matchesPathFilter(name: string, filter?: string) {
  if (!filter) return true;
  const f = filter.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/, "").toLowerCase();
  const n = name.toLowerCase();
  return n === f || n.endsWith(`/${f}`) || n.startsWith(`${f}/`) || n.includes(`/${f}/`) || n.startsWith(`${f}${NESTED_ZIP_SEPARATOR}`);
}

/**
 * Kumpulkan gambar dari satu file pengumpulan:
 * - file gambar langsung (PNG/JPG/GIF/WEBP)
 * - ZIP (termasuk ZIP di dalam ZIP 1 level) → file gambar di dalamnya
 * - DOCX/PPTX/XLSX → folder media (word/media, ppt/media, xl/media)
 * - PDF → gambar yang tertanam (screenshot/foto)
 * DOCX/PPTX/PDF yang berada di dalam ZIP ikut dibuka (1 tingkat).
 */
export async function extractImagesFromFile(buffer: Buffer, fileName: string, options: ImageExtractOptions = {}): Promise<ImageExtractResult> {
  const maxImages = Math.max(1, options.maxImages ?? 60);
  const maxTotal = options.maxTotalBytes ?? 80 * 1024 * 1024;
  const maxPdfPages = Math.max(1, options.maxPdfPages ?? 40);
  const state: ImageExtractResult = { images: [], skipped: [], truncated: false };
  let totalBytes = 0;

  /** Tambah gambar; false = batas tercapai, hentikan pemindaian. */
  const push = (img: ExtractedImage) => {
    if (state.images.length >= maxImages || totalBytes + img.bytes.length > maxTotal) {
      state.truncated = true;
      return false;
    }
    state.images.push(img);
    totalBytes += img.bytes.length;
    return true;
  };

  const scan = async (buf: Buffer, label: string, depth: number, filter?: string): Promise<boolean> => {
    const mime = detectImageMime(buf);
    if (mime) return push({ path: label, mime, bytes: buf });

    if (hasPdfSignature(buf)) {
      try {
        for (const img of await extractPdfImages(buf, label, maxPdfPages)) if (!push(img)) return false;
      } catch {
        state.skipped.push(`${label}: gambar PDF gagal dibaca (coba viewSubmissionPages)`);
      }
      return true;
    }

    if (!hasZipSignature(buf)) {
      state.skipped.push(`${label}: bukan gambar/PDF/ZIP/DOCX/PPTX`);
      return true;
    }

    // ZIP / DOCX / PPTX / XLSX (semuanya arsip ZIP).
    let entries: FlatEntry[];
    try {
      // Sisa jatah total gambar (+ ruang untuk dokumen bertingkat), bukan batas teks 24 MB.
      entries = await loadArchiveEntries(buf, maxTotal - totalBytes + MAX_ZIP_UNCOMPRESSED_BYTES);
    } catch {
      state.skipped.push(`${label}: arsip gagal dibuka`);
      return true;
    }
    // ZIP pengumpulan tingkat atas: path apa adanya. Dokumen Office / arsip bertingkat: diberi prefix asal.
    const isPlainTopZip = depth === 0 && !/\.(docx|pptx|xlsx)$/i.test(label);
    const prefix = isPlainTopZip ? "" : `${label}${NESTED_ZIP_SEPARATOR}`;
    const candidates = entries
      .filter((e) => !shouldIgnorePath(e.name) && matchesPathFilter(e.name, filter))
      .filter((e) => IMAGE_EXTENSIONS.test(e.name) || (depth === 0 && /\.(docx|pptx|xlsx|pdf)$/i.test(e.name)))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    // DOCX: urutkan gambar sesuai kemunculannya di dokumen, bukan nama file media
    // (nama media tidak selalu berurutan, sehingga "gambar 1" bisa saja foto ke-9 di dokumen).
    const docOrder = await docxMediaOrder(entries).catch(() => null);
    if (docOrder) candidates.sort((a, b) => (docOrder.get(a.name) ?? Number.MAX_SAFE_INTEGER) - (docOrder.get(b.name) ?? Number.MAX_SAFE_INTEGER));

    for (const entry of candidates) {
      const name = `${prefix}${entry.name}`;
      if (entry.declaredSize > MAX_IMAGE_ENTRY_BYTES) {
        state.skipped.push(`${name}: terlalu besar (> ${MAX_IMAGE_ENTRY_BYTES / 1048576} MB)`);
        continue;
      }
      let bytes: Buffer;
      try {
        bytes = await entry.bytes(MAX_IMAGE_ENTRY_BYTES);
      } catch {
        state.skipped.push(`${name}: gagal dibaca`);
        continue;
      }
      if (IMAGE_EXTENSIONS.test(entry.name)) {
        const entryMime = detectImageMime(bytes);
        if (!entryMime) {
          state.skipped.push(`${name}: isi bukan gambar valid`);
          continue;
        }
        if (!push({ path: name, mime: entryMime, bytes })) return false;
      } else if (!(await scan(bytes, name, depth + 1))) {
        // DOCX/PPTX/PDF di dalam ZIP sudah dipindai rekursif; false = batas tercapai.
        return false;
      }
    }
    return true;
  };

  // Filter path hanya berlaku untuk entry arsip tingkat pertama. Path hasil DOCX/PPTX berbentuk
  // "nama.docx::word/media/image1.png"; AI sering menyalinnya utuh, jadi awalan nama file dibuang
  // (sebelumnya hasilnya 0 gambar).
  let pathFilter = options.pathFilter?.trim() || undefined;
  const ownPrefix = `${fileName}${NESTED_ZIP_SEPARATOR}`.toLowerCase();
  if (pathFilter?.toLowerCase().startsWith(ownPrefix)) pathFilter = pathFilter.slice(ownPrefix.length) || undefined;
  await scan(buffer, fileName, 0, pathFilter);
  if (options.pathFilter && !state.images.length && !state.skipped.length) {
    state.skipped.push(`Tidak ada gambar yang cocok dengan path "${options.pathFilter}".`);
  }
  return state;
}

/**
 * Baca BANYAK file di dalam ZIP sekaligus (untuk ekspor DOCX / review utuh).
 * `paths` kosong → semua file kode/teks + dokumen (dibatasi maxFiles).
 */
export async function readZipEntries(
  buffer: Buffer,
  options: { paths?: string[]; maxFiles?: number; maxCharsPerFile?: number } = {},
): Promise<Array<{ path: string; kind: "code" | "doc"; content: string; truncated: boolean }>> {
  if (!hasZipSignature(buffer)) throw new ApiRequestError(415, "File ZIP tidak valid.");
  const maxFiles = options.maxFiles ?? 40;
  const perFile = options.maxCharsPerFile ?? 30_000;
  const wanted = options.paths?.map((p) => p.replace(/\\/g, "/").replace(/^\.?\//, "").toLowerCase());
  const entries = (await loadArchiveEntries(buffer))
    .filter((e) => !shouldIgnorePath(e.name) && e.declaredSize <= MAX_ZIP_ENTRY_BYTES)
    .filter((e) => (wanted?.length ? wanted.some((w) => e.name.toLowerCase() === w || e.name.toLowerCase().endsWith(`/${w}`) || e.name.toLowerCase().endsWith(`${NESTED_ZIP_SEPARATOR}${w}`)) : !NOISE_FILE.test(e.name)))
    .filter((e) => isTextLikePath(e.name) || /\.(docx|pdf|pptx)$/i.test(e.name) || /(^|\/)README(\.|$)/i.test(e.name))
    .sort((a, b) => filePriority(a.name) - filePriority(b.name))
    .slice(0, maxFiles);

  const out: Array<{ path: string; kind: "code" | "doc"; content: string; truncated: boolean }> = [];
  let totalBytes = 0;
  for (const entry of entries) {
    const lower = entry.name.toLowerCase();
    try {
      if (/\.(docx|pdf|pptx)$/.test(lower)) {
        const buf = await entry.bytes();
        const inner = lower.endsWith(".docx") ? await extractDocx(buf, perFile)
          : lower.endsWith(".pdf") ? await extractPdf(buf, perFile)
          : await extractPptx(buf, perFile);
        out.push({ path: entry.name, kind: "doc", content: inner.content, truncated: inner.truncated });
      } else {
        const raw = await entry.text();
        totalBytes += Buffer.byteLength(raw, "utf8");
        if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) break;
        const { text, truncated } = sanitizeText(raw, perFile);
        out.push({ path: entry.name, kind: "code", content: text, truncated });
      }
    } catch {
      out.push({ path: entry.name, kind: "doc", content: "[gagal dibaca]", truncated: false });
    }
  }
  return out;
}

export async function extractZip(
  buffer: Buffer,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  if (!hasZipSignature(buffer)) throw new ApiRequestError(415, "File ZIP tidak valid.");
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const perFile = options.maxCharsPerZipFile ?? DEFAULT_MAX_CHARS_PER_ZIP_FILE;

  const entries = await loadArchiveEntries(buffer);

  // ZIP bomb defense: rasio kompresi dihitung dari SELURUH entry (sinyal bom),
  // tapi batas jumlah/ukuran hanya untuk file yang terlihat (node_modules, vendor,
  // build, .git dibuang dulu). Proyek web lengkap tidak lagi ditolak.
  let declaredAll = 0;
  for (const entry of entries) declaredAll += entry.declaredSize;
  if (buffer.length > 0 && declaredAll / buffer.length > MAX_ZIP_RATIO) {
    throw new ApiRequestError(413, "Rasio kompresi arsip tidak aman untuk diproses.");
  }

  const visible = entries.filter((entry) => !shouldIgnorePath(entry.name));
  const ignoredCount = entries.length - visible.length;
  if (visible.length > MAX_ZIP_VISIBLE_ENTRIES) {
    throw new ApiRequestError(413, `Arsip berisi terlalu banyak file (${visible.length} di luar node_modules/vendor). Maksimal ${MAX_ZIP_VISIBLE_ENTRIES}.`);
  }

  // Manifest: ekstensi, framework, tree
  const extCounts: Record<string, number> = {};
  const frameworks = new Set<string>();
  const folderCounts = new Map<string, number>();
  for (const entry of visible) {
    const ext = extOf(entry.name) || "(tanpa ekstensi)";
    extCounts[ext] = (extCounts[ext] || 0) + 1;
    for (const [re, name] of FRAMEWORK_MARKERS) {
      if (re.test(entry.name)) frameworks.add(name);
    }
    // Ringkasan folder 2 tingkat: berguna saat pohon lengkap terlalu panjang.
    const parts = entry.name.replace(NESTED_ZIP_SEPARATOR, "/").split("/");
    if (parts.length > 1) {
      const key = parts.slice(0, Math.min(2, parts.length - 1)).join("/");
      folderCounts.set(key, (folderCounts.get(key) || 0) + 1);
    }
  }
  // Pohon: file penting dulu agar struktur inti tetap terlihat pada proyek besar.
  const tree = [...visible]
    .sort((a, b) => filePriority(a.name) - filePriority(b.name) || a.name.localeCompare(b.name))
    .slice(0, MAX_ZIP_TREE)
    .map((e) => e.name.replace(/[\r\n]/g, ""))
    .sort((a, b) => a.localeCompare(b));

  // Entry yang bisa dibaca → urut prioritas. File > 2 MB dan lockfile/minified dilewati.
  // docsFirst: dokumentasi proyek (catatan teknis, status fitur, hasil uji) paling berguna untuk laporan.
  const isDoc = (name: string) => /\.(md|mdx|txt)$/i.test(name) || /(^|\/)README(\.|$)/i.test(name);
  const priority = (name: string) => (options.docsFirst && isDoc(name) ? -1 : filePriority(name));
  const readable = visible
    .filter((entry) => (isTextLikePath(entry.name) || /(^|\/)README(\.|$)/i.test(entry.name)) && !NOISE_FILE.test(entry.name))
    .filter((entry) => entry.declaredSize <= MAX_ZIP_ENTRY_BYTES)
    .sort((a, b) => priority(a.name) - priority(b.name))
    .slice(0, Math.min(Math.max(options.maxZipFiles ?? MAX_ZIP_FILES_READ, 1), 1_000));

  const folders = [...folderCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40);
  const header =
    `Struktur ZIP (${visible.length} file${ignoredCount ? `, ${ignoredCount} file dependensi/build diabaikan` : ""}${frameworks.size ? `, stack: ${[...frameworks].join(", ")}` : ""}${visible.some((e) => e.name.includes(NESTED_ZIP_SEPARATOR)) ? `; entri "x.zip::path" berasal dari ZIP di dalam ZIP` : ""}):\n` +
    (folders.length ? `Folder: ${folders.map(([f, n]) => `${f} (${n})`).join(", ")}\n` : "") +
    tree.map((p) => `- ${p}`).join("\n") +
    (visible.length > tree.length ? `\n- ... ${visible.length - tree.length} file lain (baca per path bila perlu)` : "");
  const chunks: string[] = [header];
  let extractedBytes = 0;
  let total = header.length;

  for (const entry of readable) {
    if (total >= maxChars || extractedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) break;
    let raw: string;
    try {
      raw = await entry.text();
    } catch {
      continue;
    }
    extractedBytes += Buffer.byteLength(raw, "utf8");
    const { text } = sanitizeText(raw, perFile);
    const block = `\n\n[File: ${entry.name.replace(/[\r\n]/g, "")}]\n${text}`;
    chunks.push(block);
    total += block.length;
  }

  // DOCX/PDF/PPTX di dalam ZIP (umum untuk tugas laporan), baca maksimal 3.
  const docs = visible
    .filter((e) => /\.(docx|pdf|pptx)$/i.test(e.name) && e.declaredSize <= MAX_ZIP_SINGLE_READ_BYTES)
    .slice(0, 3);
  for (const entry of docs) {
    if (total >= maxChars) break;
    try {
      const buf = await entry.bytes();
      const budget = Math.min(perFile * 4, maxChars - total);
      const inner = /\.docx$/i.test(entry.name)
        ? await extractDocx(buf, budget)
        : /\.pptx$/i.test(entry.name)
          ? await extractPptx(buf, budget)
          : await extractPdf(buf, budget);
      const block = `\n\n[Dokumen: ${entry.name.replace(/[\r\n]/g, "")}]\n${inner.content}`;
      chunks.push(block);
      total += block.length;
    } catch {
      chunks.push(`\n\n[Dokumen: ${entry.name}, gagal dibaca]`);
    }
  }

  const { text, truncated } = sanitizeText(chunks.join(""), maxChars);
  return {
    content: text,
    charCount: text.length,
    kind: "code",
    truncated,
    zipManifest: {
      totalEntries: entries.length,
      readEntries: readable.length + docs.length,
      extCounts,
      frameworks: [...frameworks],
      tree,
    },
  };
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

/**
 * Deteksi format dari nama + signature, lalu ekstrak.
 * Throw ApiRequestError(415) kalau format tidak didukung.
 */
export async function extractTextFromBuffer(
  buffer: Buffer,
  fileName: string,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  const lower = fileName.toLowerCase();
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;

  if (lower.endsWith(".docx")) return extractDocx(buffer, maxChars);
  if (lower.endsWith(".pdf")) return extractPdf(buffer, maxChars);
  if (lower.endsWith(".pptx")) return extractPptx(buffer, maxChars);
  if (lower.endsWith(".ppt")) throw new ApiRequestError(415, "Format .ppt lama tidak didukung; unggah ulang sebagai .pptx atau PDF.");
  if (lower.endsWith(".xlsx")) return extractXlsx(buffer, maxChars);
  if (lower.endsWith(".xls")) throw new ApiRequestError(415, "Format .xls lama tidak didukung; simpan ulang sebagai .xlsx atau CSV.");
  if (lower.endsWith(".doc")) throw new ApiRequestError(415, "Format .doc lama tidak didukung; simpan ulang sebagai .docx atau PDF.");
  if (lower.endsWith(".zip")) return extractZip(buffer, options);
  if (isTextLikePath(lower)) {
    const { text, truncated } = sanitizeText(buffer.toString("utf8"), maxChars);
    const kind: ExtractKind = /readme|package/.test(lower) ? "code" : "note";
    return { content: text, charCount: text.length, kind, truncated };
  }
  // Fallback: DOCX/ZIP/PDF yang ekstensinya salah tapi signature benar.
  if (hasPdfSignature(buffer)) return extractPdf(buffer, maxChars);
  if (hasZipSignature(buffer)) return extractZip(buffer, options);

  throw new ApiRequestError(
    415,
    "Format belum didukung. Gunakan PDF, DOCX, PPTX, XLSX, ZIP, gambar (PNG/JPG/WebP/GIF), TXT/MD/CSV/JSON, atau file kode.",
  );
}
