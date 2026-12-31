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
import type * as Report from "../src/lib/report/generate-report.ts";
import type * as Review from "../src/lib/report/final-review.ts";

// Tanpa panggilan API sungguhan: aiClient diganti tiruan yang mencatat request.
type Request = { model: string; max_tokens: number; messages: Array<{ role: string; content: string }> };
const calls: Array<{ request: Request; options: { timeout?: number } }> = [];
let reply = (request: Request) => JSON.parse(request.messages[1].content).bab as string;

function load<T>(relative: string, dependencies: Record<string, unknown>): T {
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, {
    exports, process: { env: {} }, AbortController, setTimeout, clearTimeout,
    require(id: string) { if (Object.hasOwn(dependencies, id)) return dependencies[id]; throw new Error(`Unexpected import ${id}`); },
  });
  return exports as T;
}

const client = {
  aiClient: { chat: { completions: { create: async (request: Request, options: { timeout?: number }) => {
    calls.push({ request, options });
    return { usage: { total_tokens: 10 }, choices: [{ finish_reason: "stop", message: { content: reply(request) } }] };
  } } } },
  AI_MODEL: "write-model", AI_MODEL_FAST: "fast-model", AI_MODEL_REVIEW: "review-model",
  assertAiConfigured: () => undefined, stripDashes: (value: string) => value, stripThinking: (value: string) => value || "",
};
const report = load<typeof Report>("../src/lib/report/generate-report.ts", {
  "@/lib/report/report-intent": intent, "@/lib/report/figure-placeholders": figures, "@/lib/report/headings": headings,
  "@/lib/ai/client": client, "@/lib/ai/guard": guard, "@/lib/errors": { isAbortLikeError: () => false },
});

const refs = [{ id: "smith", doi: "10.1/smith", verified: true, authors: ["Smith, A."], year: "2020", title: "Smith Study", venue: "Journal One", citation: "Smith, A. (2020). Smith Study. Journal One. ".repeat(20), abstract: "Studi tentang katalog daring di perpustakaan universitas." }];
const project = { title: "Sistem Perpustakaan", intent: intent.normalizeReportIntent({ outputMode: "full_report" }), references: refs, outline: [{ id: "intro", title: "Pendahuluan" }, { id: "method", title: "Metode" }] };
const clean = "## Pendahuluan\n\n### 1.1 Latar\n\nPerpustakaan kampus membutuhkan sistem pencatatan yang tertib (Smith, 2020).\n";
const audit = (content: string, sectionTitle: string, index: number, auditorIssues?: string[]) =>
  report.auditChapter(project, { content, sectionTitle, index, total: 2, mode: "lengkap", ...(auditorIssues ? { auditorIssues } : {}) });

test("heading induk yang langsung diikuti sub-bab bukan heading kosong", () => {
  // Array dari konteks vm berbeda realm; bandingkan lewat JSON.
  const issues = (markdown: string) => JSON.stringify(report.detectChapterIssues(markdown, 0));
  assert.equal(issues(clean), "[]");
  assert.equal(issues("## Bab\n\n### 1.1 A\n\nIsi.\n\n### 1.2 B\n\n### 1.3 C\n\nIsi."), JSON.stringify(['heading kosong: "1.2 B"']));
  assert.equal(issues("## Bab\n\nIsi.\n\n### 1.1 Akhir"), JSON.stringify(['heading kosong: "1.1 Akhir"', "kalimat terakhir terpotong"]));
  assert.equal(issues("## Bab\n\n## Bab Lain\n\nIsi."), JSON.stringify(['heading kosong: "Bab"']));
});

test("bab yang lolos semua cek lokal tidak dikirim ke AI", async () => {
  calls.length = 0;
  const result = await audit(clean, "Pendahuluan", 0);
  assert.equal(calls.length, 0, calls[0]?.request.messages[1].content.slice(0, 300));
  assert.equal(result.changed, false);
  assert.equal(result.content, clean);
  assert.equal(result.tokensUsed, 0);
  assert.match(result.skipped ?? "", /audit AI dilewati/);
});

test("temuan auditor akhir tetap diperbaiki walau cek lokal bersih", async () => {
  calls.length = 0;
  await audit(clean, "Pendahuluan", 0, ["[sedang] Metode Waterfall belum disebut. → Sebutkan."]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].request.messages[1].content, /temuanAuditor/);
});

test("batas output audit mengikuti panjang bab, bukan 6.000 tetap", async () => {
  calls.length = 0;
  const long = `## Metode\n\n### 2.1 Tahap\n\n${"Tahap analisis kebutuhan dilakukan bersama pustakawan (Smith, 2020). ".repeat(450)}lalu dilanjutkan`;
  reply = () => `${long}.`;
  const result = await audit(long, "Metode", 1);
  reply = (request) => JSON.parse(request.messages[1].content).bab;
  assert.equal(calls.length, 1, "kalimat terakhir terpotong → perlu audit AI");
  const budget = report.auditOutputBudget(long);
  assert.equal(calls[0].request.max_tokens, budget.maxTokens);
  assert.ok(budget.maxTokens > 6000 && budget.maxTokens <= report.AUDIT_MAX_TOKENS, String(budget.maxTokens));
  assert.equal(calls[0].options.timeout, budget.timeoutMs);
  assert.ok(budget.timeoutMs >= 150_000 && budget.timeoutMs <= 280_000);
  assert.equal(result.changed, true);
  // Bab pendek tetap minimal 6.000 seperti sebelumnya.
  assert.equal(report.auditOutputBudget("pendek").maxTokens, 6000);
});

test("bab yang pasti tidak muat ditulis ulang tidak dibayar", async () => {
  calls.length = 0;
  const huge = `## Metode\n\n${"Kalimat panjang tentang metode penelitian yang dipakai. ".repeat(2000)}tanpa titik`;
  assert.equal(report.auditOutputBudget(huge).fits, false);
  const result = await audit(huge, "Metode", 1);
  assert.equal(calls.length, 0);
  assert.equal(result.content, huge);
  assert.match(result.skipped ?? "", /terlalu panjang/);
});

test("system prompt audit identik untuk semua bab; data per bab ada di pesan user", async () => {
  calls.length = 0;
  await audit(clean.replace(/\.\n$/, " dan"), "Pendahuluan", 0);
  await audit("## Metode\n\n### 2.1 Tahap\n\nAnalisis kebutuhan memakai wawancara (Smith, 2020).\n\n[Gambar: Alur - caption]\n\nAlur ini lalu", "Metode", 1);
  assert.equal(calls.length, 2);
  const [a, b] = calls.map((call) => call.request.messages[0].content);
  assert.equal(a, b, "awal prompt harus sama huruf per huruf agar cache terpakai ulang (judul bab berbeda tidak ikut)");
  assert.doesNotMatch(a, /Gambar: Alur|Analisis kebutuhan/);
  assert.match(a, /Smith Study/, "referensi ada di bagian awal yang sama");
  assert.doesNotMatch(a, /Journal One|10\.1\/smith/, "metadata panjang yang tidak dipakai auditor dibuang");
  const user = JSON.parse(calls[1].request.messages[1].content);
  assert.equal(user.judulBab, "Metode");
  assert.equal(user.nomorBab, 2);
  assert.equal(JSON.stringify(user.placeholderWajib), JSON.stringify(["[Gambar: Alur - caption]"]));
  assert.equal(user.referensi, undefined);
});

test("ilustrasi Laporan tidak lagi dibuat otomatis ($1 per gambar)", () => {
  const source = readFileSync(new URL("../src/lib/report/report-jobs.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /startImageJob/);
  assert.match(source, /ilustrasi AI tidak dibuat otomatis/);
});

test("bab ditulis dengan batas output 16.000 agar tidak perlu panggilan lanjutan", async () => {
  calls.length = 0;
  reply = () => `## Pendahuluan\n\n### 1.1 Latar\n\n${"Perpustakaan kampus membutuhkan sistem yang tertib (Smith, 2020). ".repeat(30)}`;
  const result = await report.generateChapter(project, { index: 0, total: 2, section: { id: "intro", title: "Pendahuluan", purpose: "Latar belakang", requiredDiagrams: [] }, previousSummaries: [], mode: "lengkap" });
  reply = (request) => JSON.parse(request.messages[1].content).bab;
  assert.equal(report.CHAPTER_MAX_TOKENS, 16_000);
  assert.ok(calls.length >= 1);
  assert.ok(calls.every((call) => call.request.max_tokens === 16_000), JSON.stringify(calls.map((call) => call.request.max_tokens)));
  assert.equal(result.source, "ai");
});

test("auditor akhir diberi ruang output 8.000 agar JSON vonis tidak terpotong", async () => {
  let maxTokens = 0;
  const review = load<typeof Review>("../src/lib/report/final-review.ts", {
    "@/lib/ai/client": { ...client, aiClient: { chat: { completions: { create: async (request: Request) => {
      maxTokens = request.max_tokens;
      return { choices: [{ message: { content: '{"vonis":"lulus","ringkasan":"Rapi.","masalah":[]}' } }] };
    } } } } },
    "@/lib/ai/guard": guard, "@/lib/ai/verdict-json": verdictJson, "@/lib/report/generate-report": report, "@/lib/report/report-intent": intent,
  });
  const verdict = await review.reviewReport(project, { chapters: [{ title: "Pendahuluan", content: clean, placeholder: false }], round: 1, localIssues: [] });
  assert.equal(verdict.aiUnavailable, false);
  assert.equal(maxTokens, 8000);
});

type Choice = { finish_reason?: string; message: { content: string } };
function reviewWithAnswer(choice: Choice, completionTokens = 8000) {
  const prompts: string[] = [];
  const review = load<typeof Review>("../src/lib/report/final-review.ts", {
    "@/lib/ai/client": { ...client, aiClient: { chat: { completions: { create: async (request: Request) => {
      prompts.push(request.messages[0].content);
      return { usage: { total_tokens: 40_000, completion_tokens: completionTokens }, choices: [choice] };
    } } } } },
    "@/lib/ai/guard": guard, "@/lib/ai/verdict-json": verdictJson, "@/lib/report/generate-report": report, "@/lib/report/report-intent": intent,
  });
  const events: string[] = [];
  const run = () => review.reviewReport(project, { chapters: [{ title: "Pendahuluan", content: clean, placeholder: false }, { title: "Metode", content: clean.replace("Pendahuluan", "Metode"), placeholder: false }], round: 1, localIssues: [], onEvent: (message) => events.push(message) });
  return { review, run, events, prompts };
}

const issue = (bab: string, tingkat: string, masalah: string) => ({ bab, tingkat, masalah, perbaikan: "Perbaiki." });

test("prompt auditor akhir membatasi jumlah dan panjang temuan", async () => {
  const { run, prompts } = reviewWithAnswer({ finish_reason: "stop", message: { content: '{"vonis":"lulus","ringkasan":"Rapi.","masalah":[]}' } });
  await run();
  assert.match(prompts[0], /Paling banyak 10 masalah/);
  assert.match(prompts[0], /200 karakter/);
  assert.match(prompts[0], /Karakter pertama jawaban adalah "\{"/);
});

test("JSON vonis yang terpotong: temuan yang sudah lengkap tetap dipakai", async () => {
  const full = JSON.stringify({ vonis: "perbaiki", ringkasan: "Ada \"masalah\" {penting}.", masalah: [issue("Metode", "berat", "Metode Waterfall {tahap} tidak disebut."), issue("Pendahuluan", "sedang", "Latar belakang dangkal.")] });
  const cut = full.slice(0, full.indexOf("Latar belakang") + 5);
  const { review, run, events } = reviewWithAnswer({ finish_reason: "length", message: { content: cut } });

  const parsed = review.parseVerdictJson(cut);
  assert.ok(parsed);
  assert.equal(parsed.truncated, true);
  assert.equal(parsed.data.vonis, "perbaiki");
  assert.equal(parsed.data.ringkasan, "Ada \"masalah\" {penting}.");
  assert.equal((parsed.data.masalah as unknown[]).length, 1);

  const verdict = await run();
  assert.equal(verdict.aiUnavailable, false);
  assert.equal(verdict.verdict, "perbaiki");
  const auditor = verdict.issues.filter((item) => item.origin === "auditor");
  assert.equal(auditor[0].chapter, "Metode");
  assert.equal(auditor[0].severity, "berat");
  assert.match(auditor[0].problem, /Waterfall \{tahap\}/);
  assert.ok(auditor.some((item) => /terpotong/.test(item.problem) && item.severity === "ringan"));
  assert.ok(events.some((event) => /terpotong \(finish_reason=length/.test(event) && /1 temuan lengkap/.test(event)), events.join("\n"));
});

test("JSON utuh tidak ditandai terpotong; temuan lebih dari 10 dipangkas", async () => {
  const many = Array.from({ length: 14 }, (_, i) => issue("Metode", "ringan", `Ketik kecil ${i + 1}.`));
  const { review, run } = reviewWithAnswer({ finish_reason: "stop", message: { content: "```json\n" + JSON.stringify({ vonis: "lulus", ringkasan: "Rapi.", masalah: many }) + "\n```" } });
  assert.equal(review.parseVerdictJson('{"vonis":"lulus","masalah":[]}')?.truncated, false);
  const verdict = await run();
  assert.equal(verdict.verdict, "lulus");
  assert.equal(verdict.issues.length, 10);
});

test("jawaban terpotong tanpa satu temuan lengkap: gagal dengan penyebab di log", async () => {
  const answer = '{"vonis":"perbaiki","ringkasan":"Banyak masalah.","masalah":[{"bab":"Metode","tingkat":"berat","masalah":"Metode tidak';
  const { review, run, events } = reviewWithAnswer({ finish_reason: "length", message: { content: answer } });
  assert.equal(review.parseVerdictJson(answer), null);
  assert.equal(review.parseVerdictJson("Maaf, saya tidak bisa."), null);
  const verdict = await run();
  assert.equal(verdict.aiUnavailable, true);
  const log = events.find((event) => event.startsWith("Auditor AI tidak tersedia")) ?? "";
  assert.match(log, /finish_reason=length/);
  assert.match(log, /8000 token output/);
  assert.match(log, new RegExp(`${answer.length} karakter`));
  assert.match(log, /awal: "\{"vonis":"perbaiki"/);
  assert.ok(log.length <= 400, String(log.length));
});
