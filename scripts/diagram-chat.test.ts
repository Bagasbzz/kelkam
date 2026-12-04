/**
 * Tes chat AI Diagram (U2, RENCANA bagian 36): validasi tulisan AI lewat buildDiagramFromSpec, spec ringkas dari
 * diagram tersimpan (readDiagram) bisa dibangun ulang, batas rencana/versi proyek, dan teks panjang jadi lampiran.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { buildDiagramFromSpec } from "../src/lib/uml/pipeline.ts";
import { diagramToCompactSpec } from "../src/lib/uml/print.ts";
import { SAMPLES } from "./fixtures/uml-print-samples.ts";
import { blankEnvelope, MAX_DIAGRAM_VERSIONS, planInputSchema, pushVersion, readEnvelope, type DiagramItem } from "../src/lib/server/diagram/state.ts";
import { LONG_TEXT_CHARS, splitLongMessage } from "../src/lib/client/report-attachments.ts";

const ID = "6f1c2a52-8d0e-4c43-9b8e-2f7b1d1a3c11";

test("writeDiagram: semua contoh realistis lolos buildDiagramFromSpec", () => {
  for (const sample of SAMPLES) {
    const built = buildDiagramFromSpec(sample.spec, sample.type, sample.title);
    assert.ok(built.validation.ok, `${sample.key}: ${built.validation.errors.join("; ")}`);
    assert.ok(built.data && built.data.nodes.length > 0, sample.key);
  }
});

test("writeDiagram: spec rusak ditolak dengan daftar masalah, bukan diam-diam", () => {
  const built = buildDiagramFromSpec({ steps: [{ id: "a", type: "process", text: "Proses", next: "tidak-ada" }] }, "activity", "Rusak");
  assert.equal(built.validation.ok, false);
  assert.ok(built.validation.errors.length > 0);
});

test("readDiagram: spec ringkas dari diagram tersimpan bisa dibangun ulang tanpa kehilangan langkah", () => {
  for (const sample of SAMPLES.filter((s) => s.type === "activity" || s.type === "flowchart" || s.type === "usecase" || s.type === "class")) {
    const first = buildDiagramFromSpec(sample.spec, sample.type, sample.title);
    assert.ok(first.data, sample.key);
    const spec = diagramToCompactSpec(first.data.nodes, first.data.edges, sample.type);
    const again = buildDiagramFromSpec(spec, sample.type, sample.title);
    assert.ok(again.validation.ok, `${sample.key}: ${again.validation.errors.join("; ")}`);
    assert.equal(again.data?.nodes.filter((n) => n.type !== "fragment").length, first.data.nodes.filter((n) => n.type !== "fragment").length, sample.key);
  }
});

test("proyek: rencana dibatasi 12 butir dan key sederhana", () => {
  const item = { key: "uc-sistem", type: "usecase", title: "Use Case Sistem", scope: "Semua aktor" };
  assert.ok(planInputSchema.safeParse({ items: [item] }).success);
  assert.equal(planInputSchema.safeParse({ items: Array.from({ length: 13 }, (_, i) => ({ ...item, key: `k${i}` })) }).success, false);
  assert.equal(planInputSchema.safeParse({ items: [{ ...item, key: "key dengan spasi" }] }).success, false);
});

test("proyek: amplop hanya terbaca untuk id yang sama; riwayat versi paling banyak 5", () => {
  const state = blankEnvelope(ID, "Proyek");
  assert.equal(readEnvelope(state, ID).title, "Proyek");
  assert.throws(() => readEnvelope(state, "00000000-0000-4000-8000-000000000000"));
  let item: DiagramItem = { id: ID, type: "activity", title: "A", data: { nodes: [], edges: [], lanes: [] }, source: "ai", updatedAt: "2026-12-04T00:00:00.000Z", versions: [] };
  for (let i = 0; i < 8; i++) item = { ...item, title: `A${i}`, versions: pushVersion(item, new Date().toISOString()) };
  assert.equal(item.versions.length, MAX_DIAGRAM_VERSIONS);
  assert.equal(item.versions[0].title, "A6");
});

test("chat: teks panjang dipindah ke lampiran .txt, teks pendek tetap", () => {
  assert.equal(splitLongMessage("halo").file, null);
  const long = "x".repeat(LONG_TEXT_CHARS + 1);
  const out = splitLongMessage(long, 2);
  assert.ok(out.file);
  assert.match(out.file.name, /^Teks tempel 2 /);
  assert.ok(out.message.length < 200);
});
