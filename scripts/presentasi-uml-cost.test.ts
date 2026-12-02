import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as guard from "../src/lib/ai/guard.ts";
import * as verdictJson from "../src/lib/ai/verdict-json.ts";
import { UML_SPEC_MAX_TOKENS } from "../src/lib/uml/pipeline.ts";
import type * as DeckReview from "../src/lib/server/presentasi/deck-review.ts";
import type * as Concept from "../src/lib/uml/render-concept.ts";

// Tanpa panggilan API sungguhan: aiClient diganti tiruan yang mencatat request.
type Request = { model: string; max_tokens: number; messages: Array<{ role: string; content: string }> };
type Answer = { content: string; finish_reason?: string; completion_tokens?: number };
const warnings: string[] = [];

function load<T>(relative: string, dependencies: Record<string, unknown>): T {
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, {
    exports, process: { env: {} }, AbortController, setTimeout, clearTimeout,
    console: { warn: (message: string) => warnings.push(message), info: () => undefined, error: () => undefined },
    require(id: string) { if (Object.hasOwn(dependencies, id)) return dependencies[id]; throw new Error(`Unexpected import ${id}`); },
  });
  return exports as T;
}

function clientWith(answer: (request: Request) => Answer) {
  const calls: Request[] = [];
  const client = {
    aiClient: { chat: { completions: { create: async (request: Request) => {
      calls.push(request);
      const { content, finish_reason = "stop", completion_tokens = 100 } = answer(request);
      return { usage: { total_tokens: 1000 + completion_tokens, completion_tokens }, choices: [{ finish_reason, message: { content } }] };
    } } } },
    AI_MODEL: "write-model", AI_MODEL_FAST: "fast-model", AI_MODEL_REVIEW: "review-model",
    stripThinking: (value: string) => value || "",
  };
  return { client, calls };
}

function deckReviewWith(answer: (request: Request) => Answer) {
  const { client, calls } = clientWith(answer);
  const review = load<typeof DeckReview>("../src/lib/server/presentasi/deck-review.ts", {
    "@/lib/ai/client": client, "@/lib/ai/guard": guard, "@/lib/ai/verdict-json": verdictJson,
    "@/lib/presentation/model": { inspectSlide: () => [] },
  });
  return { review, calls };
}

const slides = [
  { id: "s1", layout: "title", eyebrow: "", title: "Sistem Perpustakaan Daring", body: "Pembuka", notes: "" },
  { id: "s2", layout: "bullets", eyebrow: "", title: "Masalah peminjaman manual", body: "Antrean panjang", notes: "" },
  { id: "s3", layout: "image", eyebrow: "", title: "Solusi katalog daring", body: "Katalog", notes: "" },
] as unknown as Parameters<typeof DeckReview.reviewDeck>[0]["slides"];
const state = { chat: { messages: [{ role: "user", content: "Buat presentasi 3 slide tentang perpustakaan daring." }] }, plan: null } as unknown as Parameters<typeof DeckReview.reviewDeck>[0]["state"];
const issue = (slide: number | null, tingkat: string, masalah: string) => ({ slide, tingkat, masalah, perbaikan: "Perbaiki." });

test("auditor Presentasi diberi ruang output 4.000 dan prompt membatasi panjang temuan", async () => {
  const { review, calls } = deckReviewWith(() => ({ content: '{"vonis":"lulus","ringkasan":"Rapi.","masalah":[]}' }));
  const verdict = await review.reviewDeck({ slides, state, round: 1 });
  assert.equal(review.DECK_REVIEW_MAX_TOKENS, 4000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].max_tokens, 4000);
  assert.match(calls[0].messages[0].content, /Paling banyak 10 masalah/);
  assert.match(calls[0].messages[0].content, /200 karakter/);
  assert.match(calls[0].messages[0].content, /Karakter pertama jawaban adalah "\{"/);
  assert.equal(verdict.aiUnavailable, false);
  assert.equal(verdict.verdict, "lulus");
  assert.equal(verdict.aiError, undefined);
  assert.equal(review.deckAuditNote(verdict), "Deck lolos audit AI.");
});

test("JSON auditor Presentasi yang terpotong: temuan yang sudah lengkap tetap dipakai", async () => {
  const full = JSON.stringify({ vonis: "perbaiki", ringkasan: "Alur kurang runtut.", masalah: [issue(2, "berat", "Judul tidak menyatakan {pesan} slide."), issue(3, "sedang", "Solusi belum dijelaskan.")] });
  const cut = full.slice(0, full.indexOf("Solusi belum") + 6);
  warnings.length = 0;
  const { review } = deckReviewWith(() => ({ content: cut, finish_reason: "length", completion_tokens: 4000 }));
  const verdict = await review.reviewDeck({ slides, state, round: 1 });
  assert.equal(verdict.aiUnavailable, false);
  assert.equal(verdict.verdict, "perbaiki");
  assert.equal(verdict.summary, "Alur kurang runtut.");
  assert.equal(verdict.issues.length, 1);
  assert.equal(verdict.issues[0].slide, 2);
  assert.equal(verdict.issues[0].severity, "berat");
  assert.match(verdict.issues[0].problem, /\{pesan\}/);
  assert.match(verdict.aiError ?? "", /terpotong \(finish_reason=length, 4000 token output/);
  assert.match(verdict.aiError ?? "", /1 temuan lengkap/);
  assert.ok(warnings.some((message) => /presentasi:audit/.test(message)), warnings.join("\n"));
  assert.match(review.deckFixMessage(verdict, slides, 1), /Slide 2 \(id s2\) \[berat\]/);
});

test("auditor Presentasi gagal: penyebab tercatat, catatan pengguna menyebut alasan singkat", async () => {
  const answer = '{"vonis":"perbaiki","ringkasan":"Banyak masalah.","masalah":[{"slide":2,"tingkat":"berat","masalah":"Judul tidak';
  warnings.length = 0;
  const { review } = deckReviewWith(() => ({ content: answer, finish_reason: "length", completion_tokens: 4000 }));
  const verdict = await review.reviewDeck({ slides, state, round: 1 });
  assert.equal(verdict.aiUnavailable, true);
  assert.equal(verdict.tokensUsed, 0);
  const error = verdict.aiError ?? "";
  assert.match(error, /bukan JSON yang valid/);
  assert.match(error, /finish_reason=length/);
  assert.match(error, /4000 token output/);
  assert.match(error, new RegExp(`${answer.length} karakter`));
  assert.match(error, /awal: "\{"vonis":"perbaiki"/);
  assert.ok(error.length <= 400, String(error.length));
  assert.ok(warnings.some((message) => message.includes("finish_reason=length")), warnings.join("\n"));
  assert.match(review.deckAuditNote(verdict), /auditor AI tidak tersedia: jawaban auditor terpotong/);
  assert.doesNotMatch(review.deckAuditNote(verdict), /finish_reason/, "rincian teknis tidak tampil ke pengguna");
});

test("auditor Presentasi: JSON utuh dalam blok kode tetap terbaca, temuan lebih dari 10 dipangkas", async () => {
  const many = Array.from({ length: 14 }, (_, i) => issue(1, "ringan", `Gaya kecil ${i + 1}.`));
  const { review } = deckReviewWith(() => ({ content: "```json\n" + JSON.stringify({ vonis: "lulus", ringkasan: "Rapi.", masalah: many }) + "\n```" }));
  const verdict = await review.reviewDeck({ slides, state, round: 1 });
  assert.equal(verdict.aiUnavailable, false);
  assert.equal(verdict.verdict, "lulus");
  assert.equal(verdict.issues.length, 10);
  assert.equal(verdict.aiError, undefined);
});

test("pembuatan dan perbaikan spec UML diberi batas output 6.000; klarifikasi 900 tetap", () => {
  assert.equal(UML_SPEC_MAX_TOKENS, 6000);
  const source = readFileSync(new URL("../src/lib/uml/pipeline.ts", import.meta.url), "utf8");
  // Perbaikan menulis ulang seluruh spec; batas 2.000 (dulu) membuat spec besar pasti terpotong (U1).
  assert.match(source, /max_tokens: askFirst \? 900 : UML_SPEC_MAX_TOKENS,/);
  assert.doesNotMatch(source, /: 2800/);
});

test("spec diagram konsep diberi batas output 4.000", async () => {
  const spec = { title: "Arsitektur", groups: [{ id: "a", label: "Klien", items: ["Peramban", "Aplikasi"] }, { id: "b", label: "Server", items: ["API", "Basis data"] }, { id: "c", label: "Data", items: ["Katalog", "Anggota"] }], relations: [{ from: "a", to: "b" }, { from: "b", to: "c" }] };
  const { client, calls } = clientWith(() => ({ content: JSON.stringify(spec) }));
  const concept = load<typeof Concept>("../src/lib/uml/render-concept.ts", { "@/lib/ai/client": client });
  assert.equal(concept.CONCEPT_MAX_TOKENS, 4000);
  await concept.generateConceptForReport({ diagramType: "arsitektur", title: "Arsitektur", purpose: "Gambaran sistem", reportContext: {} });
  assert.ok(calls.length >= 1);
  assert.ok(calls.every((call) => call.max_tokens === 4000), JSON.stringify(calls.map((call) => call.max_tokens)));
});
