import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as intent from "../src/lib/report/report-intent.ts";
import * as headings from "../src/lib/report/headings.ts";
import * as figures from "../src/lib/report/figure-placeholders.ts";
import * as guard from "../src/lib/ai/guard.ts";
import * as verdictJson from "../src/lib/ai/verdict-json.ts";
import JSZip from "jszip";
import { extractZip } from "../src/lib/server/extract-text.ts";
import type * as Report from "../src/lib/report/generate-report.ts";
import type * as Review from "../src/lib/report/final-review.ts";

// Tanpa panggilan API sungguhan: aiClient diganti tiruan yang mencatat request.
type Request = { model: string; max_tokens: number; messages: Array<{ role: string; content: string }> };
const calls: Request[] = [];
let reply = (request: Request) => JSON.parse(request.messages[1].content).bab as string;

function load<T>(relative: string, dependencies: Record<string, unknown>): T {
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, {
    exports, process: { env: {} }, AbortController, setTimeout, clearTimeout, Intl,
    require(id: string) { if (Object.hasOwn(dependencies, id)) return dependencies[id]; throw new Error(`Unexpected import ${id}`); },
  });
  return exports as T;
}

const client = {
  aiClient: { chat: { completions: { create: async (request: Request) => {
    calls.push(request);
    return { usage: { total_tokens: 10 }, choices: [{ finish_reason: "stop", message: { content: reply(request) } }] };
  } } } },
  AI_MODEL: "write-model", AI_MODEL_FAST: "fast-model", AI_MODEL_REVIEW: "review-model",
  assertAiConfigured: () => undefined, stripDashes: (value: string) => value, stripThinking: (value: string) => value || "",
};
const report = load<typeof Report>("../src/lib/report/generate-report.ts", {
  "@/lib/report/report-intent": intent, "@/lib/report/figure-placeholders": figures, "@/lib/report/headings": headings,
  "@/lib/ai/client": client, "@/lib/ai/guard": guard, "@/lib/errors": { isAbortLikeError: () => false },
});
const review = load<typeof Review>("../src/lib/report/final-review.ts", {
  "@/lib/ai/client": client, "@/lib/ai/guard": guard, "@/lib/ai/verdict-json": verdictJson,
  "@/lib/report/generate-report": report, "@/lib/report/report-intent": intent,
});

// Bahan kode tiruan berbentuk keluaran extractZip: kepala struktur + blok "[File: path]".
const filler = (label: string, lines: number) => Array.from({ length: lines }, (_, i) => `// ${label} baris ${i + 1} ${"x".repeat(40)}`).join("\n");
const zipText = [
  "Struktur ZIP (6 file, stack: Flutter):\n- app/README.md\n- app/pubspec.yaml\n- app/db/migrations/001_schema.sql\n- app/lib/data/models.dart\n- app/lib/features/books/books_screen.dart\n- app/lib/core/brand.dart",
  "[File: app/README.md]\n# Pustasi\nAplikasi pertukaran buku antarmahasiswa.\n" + filler("readme", 20),
  "[File: app/pubspec.yaml]\nname: pustasi\nenvironment:\n  sdk: ^3.10.0\ndependencies:\n  supabase_flutter: ^2.0.0\n" + filler("pubspec", 10),
  "[File: app/db/migrations/001_schema.sql]\ncreate table public.books (id uuid primary key, title text not null);\n" + filler("schema", 120),
  "[File: app/lib/data/models.dart]\nclass Book { final String id; final String title; }\n" + filler("models", 120),
  "[File: app/lib/features/books/books_screen.dart]\nclass BooksScreen extends StatelessWidget {}\n" + filler("screen", 120),
  "[File: app/lib/core/brand.dart]\nconst brandColor = 0xFF0055AA;\n" + filler("brand", 120),
].join("\n\n");
const codeProject = { sources: [{ kind: "code", title: "pustasi.zip", content: zipText }] };
const totalChars = (picked: ReturnType<typeof Report.selectSourceMaterial>) => picked.reduce((sum, source) => sum + source.content.length + source.kutipanRelevan.reduce((a, s) => a + s.length, 0), 0);
const filesOf = (picked: ReturnType<typeof Report.selectSourceMaterial>) => picked.flatMap((source) => source.kutipanRelevan.map((chunk) => /^\[File: ([^\]]+)\]/.exec(chunk)?.[1] ?? "?"));

test("bahan kode: jatah bab terisi dan file dipilih menurut jenis bab", () => {
  const method = report.selectSourceMaterial(codeProject, { title: "Metode Penelitian dan Perancangan Sistem", purpose: "Kebutuhan, ERD, alur transaksi" }, 16_000);
  const result = report.selectSourceMaterial(codeProject, { title: "Hasil dan Pembahasan", purpose: "Implementasi sesuai kode" }, 16_000);
  const methodFiles = filesOf(method);
  const resultFiles = filesOf(result);
  // Dulu maksimal 4 potongan × 650 karakter per sumber (±5.000 karakter termasuk struktur).
  assert.ok(totalChars(method) > 10_000, String(totalChars(method)));
  assert.ok(totalChars(method) <= 16_000, String(totalChars(method)));
  assert.ok(methodFiles.includes("app/db/migrations/001_schema.sql") && methodFiles.includes("app/lib/data/models.dart"), methodFiles.join(", "));
  assert.ok(resultFiles.includes("app/lib/features/books/books_screen.dart"), resultFiles.join(", "));
  // Prioritas berbeda: skema lebih dulu di bab metode, layar lebih dulu di bab hasil.
  const methodSchema = method[0].kutipanRelevan.find((chunk) => chunk.includes("001_schema.sql"))!;
  const resultScreen = result[0].kutipanRelevan.find((chunk) => chunk.includes("books_screen.dart"))!;
  assert.ok(methodSchema.split("\n").length > 20, "skema mendapat beberapa potongan di bab metode");
  assert.ok(resultScreen.split("\n").length > 20, "layar mendapat beberapa potongan di bab hasil");
  // Potongan dari satu file digabung dengan label path dan diawali isi awal file.
  assert.match(methodSchema, /^\[File: app\/db\/migrations\/001_schema\.sql\]\ncreate table public\.books/);
  // Kepala struktur tetap ada.
  assert.match(method[0].content, /^Struktur ZIP/);
});

test("bahan kode: pemilihan stabil dan bahan non-kode tetap memakai aturan lama", () => {
  const a = report.selectSourceMaterial(codeProject, { title: "Metode Penelitian", purpose: "" }, 16_000);
  const b = report.selectSourceMaterial(codeProject, { title: "Metode Penelitian", purpose: "" }, 16_000);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const note = { sources: [{ kind: "note", title: "Catatan", content: Array.from({ length: 30 }, (_, i) => `Paragraf ${i} tentang metode penelitian kualitatif dan wawancara.`).join("\n\n") }] };
  const picked = report.selectSourceMaterial(note, { title: "Metode Penelitian", purpose: "wawancara" }, 16_000);
  assert.ok(picked[0].kutipanRelevan.length <= 4);
  assert.ok(picked[0].kutipanRelevan.every((chunk) => !chunk.startsWith("[File:")));
});

const ref = (id: string, title: string, year = "2026", authors = ["Mayharis, A."]) => ({ id, title, year, authors, doi: `10.1/${id}`, verified: true, venue: "Jurnal", citation: `${authors[0]} (${year}). ${title}. Jurnal.` });
const apaProject = (references: unknown[], citationStyle = "APA") => ({ title: "Pustasi", citationStyle, intent: intent.normalizeReportIntent({ outputMode: "full_report" }), references, outline: [{ id: "intro", title: "Pendahuluan" }] });

test("akhiran tahun a/b otomatis untuk penulis dan tahun yang sama", () => {
  const compact = report.compactProject(apaProject([ref("m2", "Zonasi literasi"), ref("m1", "Aplikasi pinjam buku"), ref("s1", "Supabase", "2025", ["Smith, B."])]));
  const byId = Object.fromEntries(compact.references.map((reference) => [reference.id, reference]));
  assert.equal(byId.m1.year, "2026a", "urutan a/b mengikuti judul");
  assert.equal(byId.m2.year, "2026b");
  assert.equal(byId.s1.year, "2025", "referensi unik tidak diubah");
  assert.match(byId.m1.citation, /\(2026a\)/);
  // Sitasi dengan akhiran cocok tepat satu referensi; tanpa akhiran tetap ditandai ambigu.
  const ok = report.auditCitations("Pertukaran buku (Mayharis, 2026a) dan katalog (Mayharis, 2026b).", compact);
  assert.equal(ok.unmatched.length, 0, ok.unmatched.join("; "));
  assert.equal(ok.citedNumbers.length, 2);
  const bare = report.auditCitations("Pertukaran buku (Mayharis, 2026).", compact);
  assert.match(bare.unmatched.join(";"), /Mayharis, 2026 \(ambigu; pakai 2026a\/2026b\)/);
  // Gaya numerik tidak perlu akhiran.
  const ieee = report.compactProject(apaProject([ref("m2", "Zonasi literasi"), ref("m1", "Aplikasi pinjam buku")], "IEEE"));
  assert.deepEqual(ieee.references.map((reference) => reference.year), ["2026", "2026"]);
});

test("kata umum tidak terbaca sebagai nama penulis sitasi", () => {
  const compact = report.compactProject(apaProject([ref("s1", "Supabase", "2025", ["Smith, B."])]));
  const text = "Flutter dipakai luas (Smith, 2025), sedangkan (2025) versi baru dirilis. Pada (2025) dan menurut (2025) data berubah; rilis versi 3 (sedangkan, 2025).";
  const result = report.auditCitations(text, compact);
  assert.equal(result.unmatched.length, 0, result.unmatched.join("; "));
  assert.equal(result.citedNumbers.length, 1);
});

test("putaran perbaikan menerima bahan proyek agar [ISI DATA] bisa diisi", async () => {
  calls.length = 0;
  const project = { ...apaProject([ref("s1", "Supabase", "2025", ["Smith, B."])]), sources: codeProject.sources, outline: [{ id: "method", title: "Metode Penelitian", purpose: "ERD dan alur" }] };
  const chapter = "## Metode Penelitian\n\n### 3.1 Basis Data\n\nTabel utama adalah [ISI DATA NAMA TABEL] (Smith, 2025).\n";
  await report.auditChapter(project, { content: chapter, sectionTitle: "Metode Penelitian", index: 0, total: 1, mode: "lengkap", auditorIssues: ["[sedang] Ada 1 penanda [ISI DATA] yang belum diisi. → Isi dari bahan."] });
  assert.equal(calls.length, 1);
  const payload = JSON.parse(calls[0].messages[1].content);
  assert.ok(Array.isArray(payload.sumber) && payload.sumber.length === 1);
  assert.match(JSON.stringify(payload.sumber), /create table public\.books/);
  assert.match(calls[0].messages[0].content, /ganti setiap penanda \[ISI DATA \.\.\.\] yang datanya ADA di sumber/);
  // Audit bab biasa (tanpa temuan auditor) tidak membawa bahan: awal prompt tetap sama untuk cache.
  calls.length = 0;
  await report.auditChapter(project, { content: chapter.replace(/\.\n$/, " dan"), sectionTitle: "Metode Penelitian", index: 0, total: 1, mode: "lengkap" });
  assert.equal(calls.length, 1);
  assert.equal(JSON.parse(calls[0].messages[1].content).sumber, undefined);
});

type Issue = Parameters<typeof Review.madeProgress>[0][number];
const issue = (chapter: string, severity: "berat" | "sedang" | "ringan", problem: string, origin: "otomatis" | "auditor" = "otomatis"): Issue => ({ chapter, severity, problem, fix: "Perbaiki.", origin });

test("putaran perbaikan berhenti bila tidak ada kemajuan", () => {
  const before = [issue("Metode", "sedang", "Ada 44 penanda [ISI DATA] yang belum diisi."), issue("Pendahuluan", "sedang", "1 sitasi tidak cocok: Mayharis, 2026 (ambigu)."), issue("Hasil", "berat", "Bab hasil dangkal.", "auditor")];
  // Sama persis (auditor AI memakai kata lain): tidak ada kemajuan.
  assert.equal(review.madeProgress(before, [before[0], before[1], issue("Hasil", "berat", "Pembahasan hasil kurang mendalam.", "auditor")]), false);
  // Penanda berkurang: kemajuan.
  assert.equal(review.madeProgress(before, [issue("Metode", "sedang", "Ada 12 penanda [ISI DATA] yang belum diisi."), before[1], before[2]]), true);
  // Temuan otomatis hilang: kemajuan.
  assert.equal(review.madeProgress(before, [before[0], before[2]]), true);
  // Bobot turun (berat → sedang): kemajuan.
  assert.equal(review.madeProgress(before, [before[0], before[1], issue("Hasil", "sedang", "Bab hasil dangkal.", "auditor")]), true);
  // Tidak ada data putaran sebelumnya: lanjut seperti biasa.
  assert.equal(review.madeProgress([], before), true);
  const source = readFileSync(new URL("../src/lib/report/report-jobs.ts", import.meta.url), "utf8");
  assert.match(source, /round <= MAX_FIX_ROUNDS && !stalled/);
});

test("aturan mutu hanya untuk bab yang sedang ditulis, dan auditor memeriksa keselarasan", async () => {
  assert.match(report.chapterQualityRules("Pendahuluan"), /seiring perkembangan zaman/);
  assert.match(report.chapterQualityRules("Metode Penelitian dan Perancangan Sistem"), /Waterfall/);
  assert.match(report.chapterQualityRules("Hasil dan Pembahasan"), /belum dilakukan TIDAK BOLEH/);
  assert.match(report.chapterQualityRules("Penutup"), /rumusan masalah/);
  assert.equal(report.chapterQualityRules("Lampiran"), "");
  assert.ok(report.chapterQualityRules("Tinjauan Pustaka").length < 800);
  calls.length = 0;
  reply = () => `## Pendahuluan\n\n### 1.1 Latar\n\n${"Perpustakaan kampus membutuhkan sistem yang tertib (Smith, 2025). ".repeat(20)}`;
  const project = apaProject([ref("s1", "Supabase", "2025", ["Smith, B."])]);
  await report.generateChapter(project, { index: 0, total: 1, section: { id: "intro", title: "Pendahuluan", purpose: "Latar belakang", requiredDiagrams: [] }, previousSummaries: [], mode: "lengkap" });
  reply = (request) => JSON.parse(request.messages[1].content).bab;
  assert.match(calls[0].messages[0].content, /ATURAN MUTU BAB INI:\n- Latar belakang mengalir/);
  assert.doesNotMatch(calls[0].messages[0].content, /Waterfall/, "aturan bab lain tidak ikut");
  const finalSource = readFileSync(new URL("../src/lib/report/final-review.ts", import.meta.url), "utf8");
  assert.match(finalSource, /7\. Keselarasan \(laporan penelitian\/skripsi\)/);
});

test("ZIP proyek dibaca utuh untuk Laporan: dokumentasi ikut walau kode besar", async () => {
  const zip = new JSZip();
  for (let i = 0; i < 30; i++) zip.file(`app/lib/features/fitur_${i}.dart`, `class Fitur${i} {}\n${"// kode ".repeat(900)}`);
  zip.file("app/catatan_teknis/STATUS_FITUR.md", "# Status fitur\nQR scanner belum lengkap.");
  zip.file("app/README.md", "# Pustasi");
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  // Unggahan awal (110.000 karakter, prioritas lama): kode menghabiskan jatah sebelum catatan teknis.
  const upload = await extractZip(buffer, { maxChars: 110_000, maxCharsPerZipFile: 6_000, maxZipFiles: 20 });
  assert.doesNotMatch(upload.content, /\[File: app\/catatan_teknis\/STATUS_FITUR\.md\]/);
  // Baca utuh untuk penulisan Laporan: dokumentasi dulu, semua file kode ikut tanpa terpotong.
  const full = await extractZip(buffer, { maxChars: 800_000, maxCharsPerZipFile: 40_000, maxZipFiles: 400, docsFirst: true });
  assert.match(full.content, /\[File: app\/catatan_teknis\/STATUS_FITUR\.md\]\n# Status fitur\nQR scanner belum lengkap\./);
  assert.equal((full.content.match(/\[File: app\/lib\/features\/fitur_\d+\.dart\]/g) || []).length, 30);
  assert.equal(full.truncated, false);
  assert.ok(full.content.indexOf("STATUS_FITUR.md") < full.content.indexOf("fitur_0.dart"));
  // Penulisan Laporan memakai pembacaan utuh ini untuk bahan ZIP yang punya file asli.
  const source = readFileSync(new URL("../src/lib/server/laporan/assistant.ts", import.meta.url), "utf8");
  assert.match(source, /readFullCodeMaterial\(session\.ownerId, m\)/);
});

test("sub-bab yang diminta pengguna wajib ditulis pada bab pendek, dan target kata pengguna dipakai", async () => {
  calls.length = 0;
  reply = () => `## Pendahuluan\n\n### 1.1 Latar Belakang\n\n${"Kampus perlu fasilitas yang layak. ".repeat(10)}\n\n### 1.2 Tujuan\n\n${"Observasi menilai kondisi fasilitas. ".repeat(10)}`;
  const project = { ...apaProject([]), intent: intent.classifyReportIntent("Buat laporan observasi sekitar 600 kata, tidak perlu sumber jurnal") };
  await report.generateChapter(project, { index: 0, total: 3, section: { id: "intro", title: "Pendahuluan", purpose: "Latar belakang", requiredDiagrams: [], subsections: ["1.1 Latar Belakang", "Tujuan"], targetPages: 1 }, previousSummaries: [], mode: "lengkap" });
  const system = calls[0].messages[0].content;
  assert.match(system, /Sub-bab WAJIB persis sesuai rencana/);
  assert.match(system, /"### 1\.1 Latar Belakang", "### 1\.2 Tujuan"/);
  assert.deepEqual(JSON.parse(calls[0].messages[1].content).bagianIni.subBab, ["Latar Belakang", "Tujuan"]);
  // 600 kata dibagi 3 bab, bukan "sekitar 300 kata" dari targetPages 1.
  assert.match(system, /maksimal sekitar 200 kata bagian ini/);
  assert.doesNotMatch(system, /sekitar 300 kata untuk bab ini/);
});
