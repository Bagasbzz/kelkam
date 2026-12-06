/**
 * Tes aturan cetak diagram (RENCANA bagian 36, U3, keputusan K32): 15 contoh realistis harus lolos audit kerapian
 * (0 masalah), teks kotak ≥ 10 pt dan teks garis ≥ 9 pt saat dicetak di A4, atau dipecah menjadi beberapa bagian.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { printCheck, renderForPrint, renderLaidOutForPrint } from "../src/lib/uml/print.ts";
import { parseCompactSpec, specToDiagram } from "../src/lib/uml/pipeline.ts";
import { autoLayoutDiagram } from "../src/lib/uml/diagram-guard.ts";
import { auditDiagram } from "../src/lib/uml/render-svg.ts";
import { SAMPLES } from "./fixtures/uml-print-samples.ts";
import { UML_LIMITS } from "../src/lib/uml/limits.ts";
import { expandSplitFigures } from "../src/lib/report/figure-placeholders.ts";

test("DOCX: penanda gambar diagram terpecah menjadi satu penanda per bagian", () => {
  const md = "Teks.\n[Gambar: Activity Login - Alur login mahasiswa]\nLanjut.";
  const titles = ["Activity Login (bagian 1 dari 2)", "Activity Login (bagian 2 dari 2)"];
  const out = expandSplitFigures(md, ["Activity Login"], new Map([["activity login", titles]]));
  assert.match(out, /\[Gambar: Activity Login \(bagian 1 dari 2\) - Alur login mahasiswa \(bagian 1 dari 2\)\]/);
  assert.match(out, /\[Gambar: Activity Login \(bagian 2 dari 2\) - Alur login mahasiswa \(bagian 2 dari 2\)\]/);
  assert.doesNotMatch(out, /\[Gambar: Activity Login - /);
  assert.match(out, /Lanjut\.$/);
});

for (const sample of SAMPLES) {
  test(`cetak: ${sample.title}`, () => {
    const result = renderForPrint(sample.spec, sample.type);
    assert.ok(result.parts.length >= 1);
    result.parts.forEach((part, i) => {
      assert.deepEqual(part.audit, [], `${sample.title} bagian ${i + 1}: ${part.audit.map((a) => `${a.kind}: ${a.detail}`).join(" | ")}`);
      if (result.parts.length > 1) assert.equal(part.label, `bagian ${i + 1} dari ${result.parts.length}`);
      else assert.equal(part.label, undefined);
      const check = printCheck(part.svg);
      // Satu-satunya pengecualian yang disengaja: sequence terlalu lebar (banyak peserta) diberi catatan.
      if (!result.note) {
        assert.ok(check.boxPt >= 9.95, `${sample.title}: teks kotak ${check.boxPt.toFixed(1)} pt`);
        assert.ok(check.linePt >= 8.95, `${sample.title}: teks garis ${check.linePt.toFixed(1)} pt`);
      }
    });
    if (result.note) assert.equal(sample.type, "sequence", result.note);
  });
}

test("diagram besar dipecah dan flowchart terpecah memakai konektor huruf", () => {
  const split = SAMPLES.map((s) => ({ s, r: renderForPrint(s.spec, s.type) })).filter(({ r }) => r.parts.length > 1);
  assert.ok(split.length >= 3, `hanya ${split.length} contoh yang dipecah`);
  const flow = split.find(({ s }) => s.type === "flowchart" || s.type === "activity");
  assert.ok(flow, "ada flowchart/activity yang dipecah");
  assert.match(flow!.r.parts[0].svg, />A</);
});

test("ERD padat (10 entitas, relasi menumpuk di entitas pusat) tidak saling menimpa", () => {
  const ent = (id: string, name: string) => ({ id, name, kind: "entity" as const, attributes: ["PK id", "nama"] });
  const spec = {
    elements: [
      ent("mhs", "mahasiswa"),
      ent("dsn", "dosen"),
      ent("adm", "admin"),
      ent("pgd", "pengaduan"),
      ent("kat", "kategori"),
      ent("bukti", "bukti"),
      ent("tl", "tindak_lanjut"),
      ent("unit", "unit_layanan"),
      ent("nilai", "penilaian"),
      ent("notif", "notifikasi"),
    ],
    relations: [
      { from: "mhs", to: "pgd", fromCardinality: "1", toCardinality: "0..*", label: "mengajukan" },
      { from: "dsn", to: "pgd", fromCardinality: "1", toCardinality: "0..*", label: "mengajukan" },
      { from: "kat", to: "pgd", fromCardinality: "1", toCardinality: "0..*", label: "memiliki" },
      { from: "pgd", to: "bukti", fromCardinality: "1", toCardinality: "0..*", label: "memiliki" },
      { from: "pgd", to: "tl", fromCardinality: "1", toCardinality: "0..*", label: "ditugaskan sebagai" },
      { from: "unit", to: "tl", fromCardinality: "1", toCardinality: "0..*", label: "mencatat" },
      { from: "adm", to: "tl", fromCardinality: "1", toCardinality: "0..*", label: "mencatat" },
      { from: "pgd", to: "nilai", fromCardinality: "1", toCardinality: "0..1", label: "memiliki" },
      { from: "pgd", to: "notif", fromCardinality: "1", toCardinality: "0..*", label: "memiliki" },
      { from: "mhs", to: "notif", fromCardinality: "1", toCardinality: "0..*", label: "memiliki" },
    ],
  };
  const parsed = parseCompactSpec(JSON.parse(JSON.stringify(spec)));
  const data = specToDiagram(parsed, "erd");
  const issues = auditDiagram(data);
  assert.deepEqual(issues, [], issues.map((i) => `${i.kind}: ${i.detail}`).join(" | "));
});

test("flowchart sepanjang batas baru dipecah rapi, teks tetap ≥ 10 pt", () => {
  const count = UML_LIMITS.flowSteps;
  const steps = Array.from({ length: count }, (_, i) => ({
    id: `s${i + 1}`,
    type: (i === 0 ? "start" : i === count - 1 ? "end" : "process") as "start" | "end" | "process",
    text: i === 0 ? "Mulai" : i === count - 1 ? "Selesai" : `Petugas memeriksa berkas pengaduan tahap ${i}`,
    next: i === count - 1 ? undefined : `s${i + 2}`,
  }));
  const result = renderForPrint({ title: "Alur panjang", steps }, "flowchart");
  assert.ok(result.parts.length > 1);
  assert.equal(result.note, undefined);
  for (const part of result.parts) {
    assert.deepEqual(part.audit, []);
    assert.ok(printCheck(part.svg).ok);
  }
});

test("diagram hasil edit (tanpa spec) juga dipecah di antara baris", () => {
  const sample = SAMPLES.find((s) => (s.type === "flowchart" || s.type === "activity") && renderForPrint(s.spec, s.type).parts.length > 1)!;
  const raw = specToDiagram(sample.spec, sample.type);
  const nodes = autoLayoutDiagram(raw.nodes, raw.edges, sample.type, raw.lanes);
  const result = renderLaidOutForPrint({ nodes, edges: raw.edges, lanes: raw.lanes, laneWidth: raw.laneWidth }, sample.type);
  assert.ok(result.parts.length > 1);
  for (const part of result.parts) assert.deepEqual(part.audit, []);
});
