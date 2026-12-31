import assert from "node:assert/strict";
import test from "node:test";
import { Packer } from "docx";
import JSZip from "jszip";
import { normalizeChapterHeadings, renumberSections, repairHeadingLevels } from "../src/lib/report/headings.ts";
import { buildDocxDocument } from "../src/utils/markdown-docx-exporter.ts";

/** Nomor yang ditampilkan Word, dihitung dari numbering.xml dan document.xml. */
async function wordNumbers(markdown: string) {
  const zip = await JSZip.loadAsync(await Packer.toBuffer(buildDocxDocument(markdown)));
  const document = await zip.file("word/document.xml")!.async("string");
  const numbering = await zip.file("word/numbering.xml")!.async("string");
  const count = [0, 0, 0];
  const numbers: string[] = [];
  const lists = new Set<string>();
  for (const [paragraph] of document.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    const match = /w:pStyle w:val="Heading\d"[\s\S]*?<w:ilvl w:val="(\d)"\/><w:numId w:val="(\d+)"/.exec(paragraph);
    if (!match) continue;
    lists.add(match[2]);
    const level = Number(match[1]);
    count[level] += 1;
    count.fill(0, level + 1);
    numbers.push(count.slice(0, level + 1).join("."));
  }
  return { numbers, lists: lists.size, numbering };
}

const chapter = (n: number, title: string) => `## ${title}\n\nPengantar bab.\n\n1. satu\n2. dua\n\n### ${n}.1 Sub satu\n\nIsi.\n\n### ${n}.2 Sub dua\n\nIsi.\n\n#### ${n}.2.1 Rincian\n\nIsi.`;
const draft = (second: string) => ["# Judul Laporan", chapter(1, "Pendahuluan"), second, chapter(3, "Metode"), "## Daftar Pustaka\n\nPenulis (2024)."].join("\n\n");
const EXPECTED = ["1", "1.1", "1.2", "1.2.1", "2", "2.1", "2.2", "3", "3.1", "3.2", "3.2.1"];

test("ekspor, revisi satu bab dengan tingkat heading salah, lalu ekspor lagi: nomor tetap sama dan satu daftar", async () => {
  const before = await wordNumbers(draft(chapter(2, "Landasan Teori")));
  assert.deepEqual(before.numbers, EXPECTED.toSpliced(7, 0, "2.2.1"));
  const outputs = [
    "## Landasan Teori\n\nIsi.\n\n## 2.1 Sub satu\n\nIsi.\n\n## 2.2 Sub dua\n\nIsi.",
    "# BAB II Landasan Teori\n\nIsi.\n\n## 33.1 Sub satu\n\nIsi.\n\n## 33.2 Sub dua\n\nIsi.",
    "## Landasan Teori\n\nIsi.\n\n## Sub satu\n\nIsi.\n\n## Sub dua\n\nIsi.",
  ];
  for (const output of outputs) {
    const revised = renumberSections(draft(normalizeChapterHeadings(output, { title: "Landasan Teori" })));
    let previous = "";
    for (let i = 0; i < 2; i++) {
      const after = await wordNumbers(revised);
      assert.deepEqual(after.numbers, EXPECTED, output);
      assert.equal(after.lists, 1, "semua bab memakai satu daftar bertingkat");
      if (previous) assert.equal(after.numbering, previous, "ekspor ulang menghasilkan daftar yang sama");
      previous = after.numbering;
    }
  }
});

test("draft lama yang sub-babnya terlanjur ditulis sebagai ## diperbaiki saat diekspor", async () => {
  const broken = draft("## Landasan Teori\n\nIsi.\n\n## 2.1 Sub satu\n\nIsi.\n\n## 2.2 Sub dua\n\nIsi.");
  assert.deepEqual((await wordNumbers(broken)).numbers, EXPECTED);
  // Format lain yang sah tidak disentuh.
  const classic = "# BAB I PENDAHULUAN\n\n## 1.1 Latar\n\nIsi.\n\n## Tujuan\n\nIsi.\n\n# BAB II TEORI\n\n## 2.1 Dasar\n\nIsi.";
  assert.equal(repairHeadingLevels(classic), classic);
});

test("nomor sub-bab di teks draft mengikuti urutan bab, termasuk setelah kata pengantar", () => {
  const text = renumberSections("# Judul\n\n## Kata Pengantar\n\nIsi.\n\n## Pendahuluan\n\n### 8.1 Latar\n\nIsi.\n\n### 8.4 Tujuan\n\nIsi.\n\n## Teori\n\n### 25.1 Dasar\n\n#### 25.1.7 Rinci\n\nIsi.\n\n### Tanpa nomor\n\n```\n### 9.9 kode\n```");
  assert.match(text, /### 1\.1 Latar[\s\S]*### 1\.2 Tujuan[\s\S]*### 2\.1 Dasar[\s\S]*#### 2\.1\.1 Rinci[\s\S]*### Tanpa nomor/);
  assert.match(text, /### 9\.9 kode/);
  assert.equal(renumberSections(text), text);
});

test("bagian lanjutan bab tidak membuka bab baru dan tidak kehilangan judul sub-bab", () => {
  assert.equal(normalizeChapterHeadings("## Teori\n\n## 2.3 Basis Data\n\nIsi.", { title: "Teori", subsection: true }), "### 2.3 Basis Data\n\nIsi.");
  assert.equal(normalizeChapterHeadings("## BAB II Teori\n\n### 2.1 Dasar\n\nIsi.", { title: "Teori" }), "## BAB II Teori\n\n### 2.1 Dasar\n\nIsi.");
});
