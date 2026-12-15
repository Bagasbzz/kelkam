import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import JSZip from "jszip";
import { Packer } from "docx";
import sharp from "sharp";
import { CAMPUS_CATALOG, findCampus } from "../src/lib/campus/catalog.ts";
import { applyProfileDefaults, profileInputSchema, profilePromptBlock, type ProfileBriefFields, type ProfileView } from "../src/lib/server/profile.ts";
import { buildDocxDocument } from "../src/utils/markdown-docx-exporter.ts";

function view(overrides: Partial<ProfileView> = {}): ProfileView {
  return {
    fullName: "Budi Santoso",
    studentId: "202101001",
    campusSlug: "umpalembang",
    campusName: null,
    customLogoFileId: null,
    faculty: "Fakultas Teknik",
    program: "Teknik Informatika",
    degree: "S1",
    semester: 5,
    entryYear: 2021,
    advisor: "Dr. Siti Aminah",
    researchInterest: null,
    citationStyle: "APA 7",
    writingStyle: "akademik",
    aiNotes: null,
    campusDisplayName: "Universitas Muhammadiyah Palembang",
    logoUrl: "/kampus/umpalembang.png",
    ...overrides,
  };
}

test("katalog kampus: slug unik, UM Palembang pertama, setiap logo ada di public/kampus", async () => {
  assert.equal(CAMPUS_CATALOG[0].slug, "umpalembang");
  assert.equal(new Set(CAMPUS_CATALOG.map((c) => c.slug)).size, CAMPUS_CATALOG.length);
  assert.ok(CAMPUS_CATALOG.length >= 30);
  for (const c of CAMPUS_CATALOG) {
    const file = `public${c.logo}`;
    assert.ok(fs.existsSync(file), `logo ${c.slug} tidak ada`);
    const meta = await sharp(file).metadata();
    assert.equal(meta.format, "png");
    assert.equal(meta.width, 512);
    assert.equal(meta.height, 512);
  }
  assert.equal(findCampus("unsri")?.name, "Universitas Sriwijaya");
  assert.equal(findCampus("tidak-ada"), null);
  assert.equal(findCampus(null), null);
});

test("validasi profil: string dirapikan, kosong jadi null, angka dari string, kolom asing ditolak", () => {
  const parsed = profileInputSchema.parse({
    fullName: "  Budi   Santoso ",
    studentId: "",
    semester: "5",
    entryYear: "",
    degree: "S1",
    citationStyle: null,
  });
  assert.equal(parsed.fullName, "Budi Santoso");
  assert.equal(parsed.studentId, null);
  assert.equal(parsed.semester, 5);
  assert.equal(parsed.entryYear, null);
  assert.equal(parsed.degree, "S1");
  assert.equal(parsed.citationStyle, null);

  assert.equal(profileInputSchema.safeParse({ role: "ADMIN" }).success, false);
  assert.equal(profileInputSchema.safeParse({ semester: 40 }).success, false);
  assert.equal(profileInputSchema.safeParse({ degree: "SMA" }).success, false);
  assert.equal(profileInputSchema.safeParse({ aiNotes: "x".repeat(1001) }).success, false);
});

test("applyProfileDefaults hanya mengisi kolom brief yang kosong", () => {
  const brief: ProfileBriefFields & { topic: string } = { studentName: "", lecturer: "Pak Joko", program: "  ", topic: "Basis data" };
  const out = applyProfileDefaults(brief, view());
  assert.equal(out.studentName, "Budi Santoso");
  assert.equal(out.lecturer, "Pak Joko", "dosen yang disebut pengguna untuk dokumen ini tidak ditimpa");
  assert.equal(out.program, "Teknik Informatika");
  assert.equal(out.institution, "Universitas Muhammadiyah Palembang");
  assert.equal(out.studentId, "202101001");
  assert.equal(out.citationStyle, "APA 7");
  assert.equal(out.formality, "akademik");
  assert.equal(out.topic, "Basis data");
  assert.deepEqual(applyProfileDefaults(brief, null), brief);
});

test("profilePromptBlock memuat kolom terisi dan larangan bertanya ulang; kosong bila profil kosong", () => {
  const block = profilePromptBlock(view());
  assert.match(block, /PROFIL PENGGUNA/);
  assert.match(block, /Nama lengkap: Budi Santoso/);
  assert.match(block, /Kampus: Universitas Muhammadiyah Palembang/);
  assert.match(block, /JANGAN tanyakan lagi/);
  assert.doesNotMatch(block, /Minat/);
  assert.equal(profilePromptBlock(null), "");
  const empty = Object.fromEntries(Object.keys(view()).map((k) => [k, null])) as unknown as ProfileView;
  assert.equal(profilePromptBlock(empty), "");
});

test("sampul DOCX memuat gambar logo bila profil punya logo", async () => {
  const png = new Uint8Array(fs.readFileSync("public/kampus/umpalembang.png"));
  const cover = { title: "Laporan Praktikum", author: "Budi", institution: "Universitas Muhammadiyah Palembang" };

  const withLogo = await JSZip.loadAsync(await Packer.toBuffer(buildDocxDocument("# Bab\n\nIsi.", { profile: { cover: { ...cover, logo: { data: png, width: 512, height: 512 } } } })));
  const media = Object.keys(withLogo.files).filter((f) => f.startsWith("word/media/"));
  assert.equal(media.length, 1);
  const xml = await withLogo.file("word/document.xml")!.async("string");
  assert.doesNotMatch(xml, /\[Logo kampus\]/);

  const without = await JSZip.loadAsync(await Packer.toBuffer(buildDocxDocument("# Bab\n\nIsi.", { profile: { cover } })));
  assert.equal(Object.keys(without.files).filter((f) => f.startsWith("word/media/")).length, 0);
  assert.match(await without.file("word/document.xml")!.async("string"), /\[Logo kampus\]/);
});
