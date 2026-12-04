/**
 * Tes tahap U1 Diagram (RENCANA bagian 36): pesan gagal spesifik, tanpa pemotongan diam-diam,
 * tebak tipe diagram yang lebih ketat, dan schema struktural di mode langsung.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { inferDiagramTypeFromPrompt, validateSpec, type CompactSpecLike } from "../src/lib/uml/diagram-guard.ts";
import {
  UmlGenerationError,
  buildStrictSystemPrompt,
  describeUmlFailure,
  errorToResult,
  parseModelSpec,
  specToDiagram,
} from "../src/lib/uml/pipeline.ts";
import { AiBudgetError } from "../src/lib/server/ai-budget.ts";
import { UML_LIMITS } from "../src/lib/uml/limits.ts";

test("tipe diagram ditebak hanya dari frasa jelas, yang pertama disebut menang", () => {
  const cases: [string, string | null][] = [
    ["Buat activity diagram dari use case login mahasiswa", "activity"],
    ["buat use case untuk admin dan mahasiswa", "usecase"],
    ["Buat diagram kelas sistem perpustakaan", "class"],
    ["ERD sistem pengaduan kampus", "erd"],
    ["Buat sequence diagram login", "sequence"],
    ["Buat diagram komponen aplikasi", "component"],
    ["Buat state machine diagram status pengaduan", "state"],
    // Kata lepas tidak lagi mengubah tipe.
    ["Buat flowchart login, state pengguna disimpan oleh component Auth", "flowchart"],
    ["alur deployment aplikasi ke server kampus", null],
    ["tampilkan status pengaduan dan aktivitas petugas", null],
  ];
  for (const [prompt, expected] of cases) assert.equal(inferDiagramTypeFromPrompt(prompt), expected, prompt);
});

test("kode yang ditempel tidak ikut ditebak", () => {
  assert.equal(inferDiagramTypeFromPrompt("Buat diagram dari kode ini:\n```ts\nclass User { state = 'aktif' }\n// component diagram\n```"), null);
  assert.equal(inferDiagramTypeFromPrompt("Buat sequence diagram login\nexport class AuthController {\n  // class diagram\n  login() {}\n}"), "sequence");
});

const chainSteps = (count: number) => Array.from({ length: count }, (_, i) => ({
  id: `s${i + 1}`,
  type: i === 0 ? "start" : i === count - 1 ? "end" : "process",
  text: i === 0 ? "Mulai" : i === count - 1 ? "Selesai" : `Proses tahap ${i}`,
  next: i === count - 1 ? undefined : `s${i + 2}`,
}));

test("langkah berlebih tidak dibuang diam-diam: validasi menyebut jumlahnya, render tetap utuh", () => {
  const spec: CompactSpecLike = { title: "Alur panjang", steps: chainSteps(UML_LIMITS.flowSteps + 2) };
  const result = validateSpec(spec, "flowchart");
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes(`berjumlah ${UML_LIMITS.flowSteps + 2}, batasnya ${UML_LIMITS.flowSteps}`)), result.errors.join(" | "));
  // Tidak ada error menyesatkan akibat langkah yang hilang.
  assert.ok(!result.errors.some((e) => /next yang valid|tidak terhubung/.test(e)), result.errors.join(" | "));
  const diagram = specToDiagram(spec as never, "flowchart");
  assert.equal(diagram.nodes.length, UML_LIMITS.flowSteps + 2);

  const atLimit = validateSpec({ title: "Alur", steps: chainSteps(UML_LIMITS.flowSteps) }, "flowchart");
  assert.equal(atLimit.errors.filter((e) => e.includes("batasnya")).length, 0);
});

test("batas use case, sequence, dan struktural memberi pesan berjumlah", () => {
  const actors = Array.from({ length: UML_LIMITS.actors + 1 }, (_, i) => ({ id: `a${i}`, name: `Aktor ${i}` }));
  const uc = validateSpec({ actors, usecases: actors.map((a, i) => ({ id: `u${i}`, text: `Kelola data ${i}`, actors: [a.id] })) }, "usecase");
  assert.ok(uc.errors.some((e) => e.startsWith(`Aktor berjumlah ${UML_LIMITS.actors + 1}`)), uc.errors.join(" | "));

  const participants = [{ id: "u", name: "User" }, { id: "s", name: "Sistem" }];
  const messages = Array.from({ length: UML_LIMITS.messages + 1 }, (_, i) => ({ from: i % 2 ? "s" : "u", to: i % 2 ? "u" : "s", text: `Pesan ${i + 1}` }));
  const seq = validateSpec({ participants, messages }, "sequence");
  const seqLimit = seq.errors.filter((e) => e.startsWith("Pesan sequence berjumlah"));
  assert.equal(seqLimit.length, 1, "batas pesan hanya dilaporkan sekali");

  const elements = Array.from({ length: UML_LIMITS.elements + 1 }, (_, i) => ({ id: `c${i}`, name: `Kelas${i}`, kind: "class" as const }));
  const st = validateSpec({ elements, relations: [] }, "class");
  assert.ok(st.errors.some((e) => e.startsWith(`Elemen berjumlah ${UML_LIMITS.elements + 1}`)), st.errors.join(" | "));
});

test("jawaban AI terpotong diselamatkan bila ada bagian yang lengkap", () => {
  const cut = '{"needsClarification":false,"title":"Login","steps":[{"id":"s1","type":"start","text":"Mulai","next":"s2"},{"id":"s2","type":"process","text":"Isi form","next":"s3"},{"id":"s3","type":"pro';
  const parsed = parseModelSpec(cut, "length", "flowchart");
  assert.equal(parsed.salvaged, true);
  assert.equal(parsed.spec.steps?.length, 2);
  assert.equal(parsed.spec.needsClarification, false);

  const whole = parseModelSpec('{"title":"Login","steps":[{"id":"s1","type":"start","text":"Mulai"}]}', "stop", "flowchart");
  assert.equal(whole.salvaged, false);
});

test("jawaban AI yang tidak bisa dipakai menghasilkan kode gagal yang tepat", () => {
  const codeOf = (fn: () => unknown) => {
    try { fn(); return null; } catch (error) { return error instanceof UmlGenerationError ? error.code : "lain"; }
  };
  assert.equal(codeOf(() => parseModelSpec("", "stop", "flowchart")), "empty");
  assert.equal(codeOf(() => parseModelSpec("", "length", "flowchart")), "truncated");
  assert.equal(codeOf(() => parseModelSpec('{"title":"Lo', "length", "flowchart")), "truncated");
  assert.equal(codeOf(() => parseModelSpec("Maaf, saya tidak bisa membuat diagram itu.", "stop", "flowchart")), "unreadable");
});

test("error provider, jaringan, dan anggaran dipetakan ke pesan spesifik", () => {
  assert.equal(describeUmlFailure(Object.assign(new Error("Rate limited"), { status: 429 })).code, "provider-busy");
  assert.equal(describeUmlFailure(Object.assign(new Error("Unauthorized"), { status: 401 })).code, "provider-auth");
  assert.equal(describeUmlFailure(Object.assign(new Error("Bad request"), { status: 400 })).code, "provider-rejected");
  assert.equal(describeUmlFailure(Object.assign(new Error("Bad gateway"), { status: 502 })).code, "provider-down");
  assert.equal(describeUmlFailure(new TypeError("fetch failed")).code, "network");
  assert.equal(describeUmlFailure(new Error("Request timed out.")).status, 504);
  const budget = describeUmlFailure(new AiBudgetError("Batas biaya AI harian tercapai."));
  assert.equal(budget.code, "budget");
  assert.equal(budget.message, "Batas biaya AI harian tercapai.");

  const result = errorToResult(new UmlGenerationError("truncated", "pesan uji"));
  assert.equal(result.payload.errorCode, "truncated");
  assert.equal(result.payload.error, "pesan uji");
  assert.doesNotMatch(String(errorToResult(new Error("x")).payload.error), /gunakan mode tanya dulu/i);
});

test("mode langsung diagram struktural memuat schema struktural dan batasnya", () => {
  for (const type of ["class", "erd", "state", "component", "deployment"] as const) {
    const prompt = buildStrictSystemPrompt(type, "direct", false, "Buat diagram", null, null, "");
    assert.match(prompt, /Schema class\/state\/erd\/component\/deployment/, type);
    assert.match(prompt, new RegExp(`maksimal ${UML_LIMITS.elements} elemen`), type);
    assert.doesNotMatch(prompt, /Schema flowchart\/activity/, type);
  }
  const flow = buildStrictSystemPrompt("activity", "direct", false, "Buat activity login", null, null, "");
  assert.match(flow, new RegExp(`maksimal ${UML_LIMITS.flowSteps} langkah`));
  const ask = buildStrictSystemPrompt("class", "clarify", true, "Buat class", null, null, "");
  assert.doesNotMatch(ask, /Schema class\/state/);
});
