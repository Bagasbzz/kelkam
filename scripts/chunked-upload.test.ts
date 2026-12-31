import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import JSZip from "jszip";
import { Document, Packer, Paragraph, TextRun } from "docx";
import { FileUpload, Prisma } from "@prisma/client";
import { prisma } from "../src/lib/db/prisma.ts";
import { appendChunk, cancelChunkedUpload, finishChunkedUpload, startChunkedUpload } from "../src/lib/storage/chunked-upload.ts";
import { MAX_MATERIAL_FILE_BYTES, UPLOAD_CHUNK_BYTES } from "../src/lib/file-limits.ts";
import { extractDocx, extractImagesFromFile } from "../src/lib/server/extract-text.ts";
import { chapterSections, findSectionIndex, sectionWithChildrenEnd } from "../src/lib/server/laporan/assistant.ts";

async function storage(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "chunked-upload-"));
  const previousDir = process.env.UPLOAD_DIR;
  process.env.UPLOAD_DIR = root;
  const rows: FileUpload[] = [];
  const originalLookup = prisma.fileUpload.findUnique;
  const originalCreate = prisma.fileUpload.create;
  prisma.fileUpload.findUnique = (async ({ where }: { where: Prisma.FileUploadWhereUniqueInput }) => {
    const scope = where.ownerId_sha256;
    return rows.find((row) => (where.id ? row.id === where.id : row.ownerId === scope?.ownerId && row.sha256 === scope?.sha256)) ?? null;
  }) as unknown as typeof originalLookup;
  prisma.fileUpload.create = (async ({ data }: { data: Prisma.FileUploadUncheckedCreateInput }) => {
    const row = { ...data, id: `upload-${rows.length + 1}`, createdAt: new Date() } as FileUpload;
    rows.push(row);
    return row;
  }) as unknown as typeof originalCreate;
  t.after(async () => {
    prisma.fileUpload.findUnique = originalLookup;
    prisma.fileUpload.create = originalCreate;
    if (previousDir === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previousDir;
    await rm(root, { recursive: true, force: true });
  });
  return { root, rows };
}

const body = (bytes: Buffer) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(bytes)); c.close(); } });

test("large files arrive in chunks, survive a resent chunk, and land on disk as one upload row", async (t) => {
  const { root, rows } = await storage(t);
  const file = Buffer.alloc(UPLOAD_CHUNK_BYTES * 2 + 1234);
  for (let i = 0; i < file.length; i += 4096) file[i] = i % 251;
  const started = await startChunkedUpload("owner-a", { name: "laporan.pdf", size: file.length, type: "application/pdf" });
  assert.equal(started.chunkBytes, UPLOAD_CHUNK_BYTES);

  const first = file.subarray(0, UPLOAD_CHUNK_BYTES);
  assert.equal((await appendChunk("owner-a", started.uploadId, 0, body(first))).received, UPLOAD_CHUNK_BYTES);
  // Balasan hilang, browser mengirim ulang potongan yang sama: tidak boleh tergandakan.
  assert.equal((await appendChunk("owner-a", started.uploadId, 0, body(first))).received, UPLOAD_CHUNK_BYTES);
  // Potongan melompat ditolak dengan posisi yang benar.
  await assert.rejects(appendChunk("owner-a", started.uploadId, UPLOAD_CHUNK_BYTES * 2, body(file.subarray(UPLOAD_CHUNK_BYTES * 2))),
    (error: { status?: number; received?: number }) => error.status === 409 && error.received === UPLOAD_CHUNK_BYTES);
  // Pengguna lain tidak bisa menulis ke unggahan ini.
  await assert.rejects(appendChunk("owner-b", started.uploadId, UPLOAD_CHUNK_BYTES, body(file.subarray(UPLOAD_CHUNK_BYTES))), /tidak ditemukan/);
  // Belum lengkap tidak bisa disatukan.
  await assert.rejects(finishChunkedUpload("owner-a", started.uploadId), /belum lengkap/);

  await appendChunk("owner-a", started.uploadId, UPLOAD_CHUNK_BYTES, body(file.subarray(UPLOAD_CHUNK_BYTES, UPLOAD_CHUNK_BYTES * 2)));
  await appendChunk("owner-a", started.uploadId, UPLOAD_CHUNK_BYTES * 2, body(file.subarray(UPLOAD_CHUNK_BYTES * 2)));
  const saved = await finishChunkedUpload("owner-a", started.uploadId);
  assert.equal(saved.size, file.length);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].size, file.length);
  assert.deepEqual(await readFile(saved.filePath), file);
  // Folder sementara dibersihkan.
  assert.deepEqual(await readdir(path.join(root, ".chunks", "owner-a")), []);
});

test("chunked upload rejects oversized, blocked, spoofed, and overlong chunks", async (t) => {
  await storage(t);
  await assert.rejects(startChunkedUpload("owner-a", { name: "besar.zip", size: MAX_MATERIAL_FILE_BYTES + 1 }), /maksimal 100 MB/);
  await assert.rejects(startChunkedUpload("owner-a", { name: "virus.exe", size: 10 }), (e: { status?: number }) => e.status === 415);
  await assert.rejects(startChunkedUpload("owner-a", { name: ".env", size: 10 }), /rahasia/);

  const fake = await startChunkedUpload("owner-a", { name: "foto.png", size: 20, type: "image/png" });
  await appendChunk("owner-a", fake.uploadId, 0, body(Buffer.alloc(20, 7)));
  await assert.rejects(finishChunkedUpload("owner-a", fake.uploadId), (e: { status?: number }) => e.status === 415);

  const small = await startChunkedUpload("owner-a", { name: "a.txt", size: 10, type: "text/plain" });
  await assert.rejects(appendChunk("owner-a", small.uploadId, 0, body(Buffer.alloc(11, 1))), (e: { status?: number }) => e.status === 413);
  // Potongan yang ditolak tidak meninggalkan byte; kirim ulang berhasil.
  assert.equal((await appendChunk("owner-a", small.uploadId, 0, body(Buffer.alloc(10, 1)))).received, 10);
  await cancelChunkedUpload("owner-a", small.uploadId);
  await assert.rejects(finishChunkedUpload("owner-a", small.uploadId), /tidak ditemukan/);
  await assert.rejects(appendChunk("owner-a", "../../etc", 0, body(Buffer.alloc(1))), /tidak ditemukan/);
});

test("documents full of photos keep their text readable and all photos extractable", async () => {
  const docx = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun("Dokumentasi kegiatan lapangan")] })] }] }));
  const zip = await JSZip.loadAsync(docx);
  const png = (fill: number) => {
    const bytes = Buffer.alloc(10 * 1024 * 1024, fill);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(bytes);
    return bytes;
  };
  // 3 × 10 MB foto: dulu ditolak "Isi dokumen terlalu besar" dan pengambilan gambar berhenti di 24 MB.
  for (let i = 1; i <= 3; i++) zip.file(`word/media/foto${i}.png`, png(i), { compression: "STORE" });
  const big = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
  const text = await extractDocx(big);
  assert.match(text.content, /Dokumentasi kegiatan lapangan/);
  const images = await extractImagesFromFile(big, "laporan.docx", { maxImages: 10 });
  assert.equal(images.images.length, 3, images.skipped.join("; "));
  // Path yang disalin utuh dari daftar gambar ("laporan.docx::word/media/foto2.png") tetap menemukan gambarnya.
  const one = await extractImagesFromFile(big, "laporan.docx", { pathFilter: images.images[1].path });
  assert.equal(one.images.length, 1, one.skipped.join("; "));
  assert.equal(one.images[0].path, images.images[1].path);
});

test("section revision spans the chapter with its subsections and matches titles exactly first", () => {
  const sections = [
    { title: "BAB I PENDAHULUAN", level: 2, start: 0 },
    { title: "1.1 Latar Belakang", level: 3, start: 4 },
    { title: "1.2 Rumusan Masalah", level: 3, start: 9 },
    { title: "BAB II TINJAUAN PUSTAKA", level: 2, start: 14 },
    { title: "2.1 Penelitian Terdahulu", level: 3, start: 18 },
  ];
  assert.equal(sectionWithChildrenEnd(sections, 0, 30), 14);
  assert.equal(sectionWithChildrenEnd(sections, 1, 30), 9);
  assert.equal(sectionWithChildrenEnd(sections, 2, 30), 14);
  assert.equal(sectionWithChildrenEnd(sections, 4, 30), 30);
  assert.equal(findSectionIndex(sections, "Rumusan Masalah"), 2);
  assert.equal(findSectionIndex(sections, "Pendahuluan"), 0);
  assert.equal(findSectionIndex(sections, "bab ii tinjauan pustaka"), 3);
  assert.equal(findSectionIndex(sections, "tidak ada"), -1);
});

test("gambar hasil tool dipangkas dari yang lama agar total per permintaan tidak lewat batas anggaran", async () => {
  const { limitRequestImages } = await import("../src/lib/server/agent-runs/engine.ts");
  const { MAX_AI_REQUEST_IMAGES } = await import("../src/lib/server/ai-budget.ts");
  const img = { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } };
  // Bentuk pesan sama seperti imagesToUserMessage: label tepat sebelum tiap gambar.
  const toolMsg = (n: number, tag = "x") => ({ role: "user", content: [{ type: "text", text: `${n} gambar dari hasil tool terakhir (${tag})` }, ...Array.from({ length: n }, (_, k) => [{ type: "text", text: `Gambar berikut: ${tag}${k + 1}` }, img]).flat()] });
  const count = (ms: Array<{ content: unknown }>) => ms.reduce((t, m) => t + (Array.isArray(m.content) ? m.content.filter((p: { type: string }) => p.type === "image_url").length : 0), 0);

  // Dua kelompok berisi 6 gambar (kasus yang gagal di situs live): kelompok terbaru utuh, kelompok lama
  // diganti catatan seluruhnya (dipotong sebagian membuat model mengira isi gambar berubah-ubah).
  const two = [{ role: "user", content: "lihat semua foto" }, toolMsg(6, "a"), { role: "assistant", content: "lanjut" }, toolMsg(6, "b")];
  const out = limitRequestImages(two as never) as Array<{ content: unknown }>;
  assert.ok(count(out) <= MAX_AI_REQUEST_IMAGES);
  assert.equal(count([out[3]]), 6);
  assert.equal(typeof out[1].content, "string");
  assert.match(String(out[1].content), /gambar lama dihapus/);

  // Dua kelompok berisi 4 (ukuran kelompok tool bahan sekarang): keduanya utuh.
  const fours = [toolMsg(4), toolMsg(4)];
  assert.equal(limitRequestImages(fours as never), fours);

  // Tiga kelompok berisi 4: yang paling lama menjadi catatan teks saja.
  const three = [toolMsg(4), toolMsg(4), toolMsg(4)];
  const out3 = limitRequestImages(three as never) as Array<{ content: unknown }>;
  assert.equal(count(out3), MAX_AI_REQUEST_IMAGES);
  assert.equal(typeof out3[0].content, "string");

  // Lampiran gambar pengguna tidak dipangkas; kelompok terbaru dipotong bersama labelnya.
  const user = { role: "user", content: [{ type: "text", text: "foto saya" }, img, img, img] };
  const out4 = limitRequestImages([user, toolMsg(6, "c")] as never) as Array<{ content: Array<{ type: string; text?: string }> }>;
  assert.equal(count([out4[0]]), 3);
  assert.equal(count(out4), MAX_AI_REQUEST_IMAGES);
  const labels = out4[1].content.filter((p) => p.text?.startsWith("Gambar berikut: ")).map((p) => p.text);
  assert.deepEqual(labels, ["Gambar berikut: c1", "Gambar berikut: c2", "Gambar berikut: c3", "Gambar berikut: c4", "Gambar berikut: c5"]);
  // Setiap gambar yang tersisa tepat didahului labelnya.
  out4[1].content.forEach((p, k) => { if (p.type === "image_url") assert.match(String(out4[1].content[k - 1].text), /^Gambar berikut: /); });

  // Di bawah batas: tidak diubah.
  const small = [toolMsg(4)];
  assert.equal(limitRequestImages(small as never), small);
});

test("judul dokumen '#' tidak dihitung sebagai bab saat menomori revisi subbab", () => {
  const withTitle = [{ title: "Laporan Observasi", level: 1 }, { title: "Pendahuluan", level: 2 }, { title: "Hasil Observasi", level: 2 }, { title: "2.1 Gerbang", level: 3 }, { title: "Penutup", level: 2 }];
  const chapters = chapterSections(withTitle);
  assert.deepEqual(chapters.map((c) => c.title), ["Pendahuluan", "Hasil Observasi", "Penutup"]);
  // Subbab 2.1 berada di bab ke-2 (indeks 1), bukan ke-3.
  assert.equal(chapters.indexOf(withTitle[2]), 1);
  // Draf yang memakai "#" untuk bab tetap dikenali.
  const hashOnly = [{ title: "BAB I", level: 1 }, { title: "1.1 Latar", level: 3 }, { title: "BAB II", level: 1 }];
  assert.equal(chapterSections(hashOnly).length, 2);
});

test("Presentasi: foto besar (> 4 MB) di DOCX diperkecil dan tetap masuk, bukan dibuang", async (t) => {
  const { rows } = await storage(t);
  const { createCanvas } = await import("@napi-rs/canvas");
  const { saveUpload } = await import("../src/lib/storage/upload.ts");
  const { extractMaterialImages } = await import("../src/lib/server/presentasi/material-images.ts");
  const { inspectImage } = await import("../src/lib/server/image-convert.ts");
  const photo = () => {
    const c = createCanvas(1800, 1400);
    const g = c.getContext("2d");
    const img = g.createImageData(1800, 1400);
    for (let i = 0; i < img.data.length; i++) img.data[i] = (i + 3) % 4 === 0 ? 255 : (Math.random() * 255) | 0;
    g.putImageData(img, 0, 0);
    return c.toBuffer("image/png");
  };
  const docx = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun("Dokumentasi")] })] }] }));
  const zip = await JSZip.loadAsync(docx);
  const big = [photo(), photo(), photo()];
  assert.ok(big.every((b) => b.length > 4 * 1024 * 1024), "foto uji harus di atas 4 MB");
  big.forEach((b, i) => zip.file(`word/media/image${i + 1}.png`, b, { compression: "STORE" }));
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
  const saved = await saveUpload({ ownerId: "owner-p", buffer, originalName: "dokumentasi.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const images = await extractMaterialImages("owner-p", saved.id, "dokumentasi.docx");
  assert.equal(images.length, 3);
  for (const image of images) {
    const row = rows.find((r) => r.id === image.fileId)!;
    assert.ok(row.size <= 4 * 1024 * 1024, `gambar tersimpan ${row.size} byte`);
    const info = inspectImage(await readFile(row.filePath));
    assert.equal(Math.max(info.width, info.height), 1800);
  }
});

test("Presentasi: 45 gambar berketerangan di DOCX terbaca semua dan bisa dibaca AI per halaman", async (t) => {
  await storage(t);
  const { createCanvas } = await import("@napi-rs/canvas");
  const { ImageRun } = await import("docx");
  const { saveUpload } = await import("../src/lib/storage/upload.ts");
  const { extractMaterialImages } = await import("../src/lib/server/presentasi/material-images.ts");
  const { chatStateBlocks, runChatTool, FIGURE_PAGE } = await import("../src/lib/server/presentasi/chat.ts");
  const { envelopeSchema } = await import("../src/lib/server/presentasi/state.ts");
  const { createStarterDeck } = await import("../src/lib/presentation/model.ts");
  const COUNT = 45;
  const png = (n: number) => {
    const c = createCanvas(420, 300);
    const g = c.getContext("2d");
    g.fillStyle = "white"; g.fillRect(0, 0, 420, 300);
    for (let i = 0; i < 60; i++) { g.fillStyle = `rgb(${(n * 37 + i * 11) % 255},${(i * 29) % 255},${(n * 13) % 255})`; g.fillRect((i * 53 + n) % 400, (i * 31) % 280, 30, 12); }
    return c.toBuffer("image/png");
  };
  const children = Array.from({ length: COUNT }, (_, i) => [
    new Paragraph({ children: [new ImageRun({ type: "png", data: png(i + 1), transformation: { width: 210, height: 150 } })] }),
    new Paragraph({ children: [new TextRun(`Gambar 4.${i + 1} Tampilan halaman ke-${i + 1}`)] }),
  ]).flat();
  const buffer = await Packer.toBuffer(new Document({ sections: [{ children }] }));
  const saved = await saveUpload({ ownerId: "owner-p", buffer, originalName: "laporan.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const images = await extractMaterialImages("owner-p", saved.id, "laporan.docx");
  assert.equal(images.length, COUNT);
  images.forEach((image, i) => assert.ok(image.title.startsWith(`Gambar 4.${i + 1} Tampilan halaman ke-${i + 1}`), image.title));

  const state = envelopeSchema.parse({ kind: "presentation", schemaVersion: 1, revision: 1, updatedAt: "2026-12-01T00:00:00.000Z", deck: createStarterDeck("editorial"), history: [], materials: [{ id: "m1", fileId: saved.id, title: "Laporan", fileName: "laporan.docx", kind: "docx", images }] });
  const block = chatStateBlocks({ state, availableArt: [], proposalPending: false }, "run").find((item) => item.key === "gambar")!.text;
  assert.ok(block.includes(images[FIGURE_PAGE - 1].fileId) && !block.includes(images[FIGURE_PAGE].fileId));
  assert.match(block, new RegExp(`${FIGURE_PAGE} dari ${COUNT} gambar`));
  const list = (args: Record<string, unknown>) => runChatTool("listFigures", args, {} as never, state) as Promise<{ gambar: { fileId: string }[]; adaLanjutan: boolean; offsetBerikutnya?: number; totalGambar: number }>;
  const seen: string[] = [];
  for (let offset: number | undefined = 0; offset !== undefined;) { const page = await list({ offset }); seen.push(...page.gambar.map((item) => item.fileId)); assert.ok(JSON.stringify(page).length < 14_000); offset = page.offsetBerikutnya; }
  assert.deepEqual(seen, images.map((image) => image.fileId));
  assert.deepEqual((await list({ cari: "ke-45" })).gambar.map((item) => item.fileId), [images[44].fileId]);
});

test("gambar DOCX berurutan sesuai dokumen dan lembar kontak memuat beberapa foto dalam satu gambar", async () => {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { ImageRun } = await import("docx");
  const { contactSheet, inspectImage } = await import("../src/lib/server/image-convert.ts");
  const png = (shade: number) => {
    const c = createCanvas(200 + shade, 100);
    const g = c.getContext("2d");
    g.fillStyle = `rgb(${shade},0,0)`;
    g.fillRect(0, 0, 200 + shade, 100);
    return c.toBuffer("image/png");
  };
  // Lebar unik per foto agar urutan bisa dikenali dari dimensinya.
  const widths = [10, 50, 30, 70, 20];
  const doc = await Packer.toBuffer(new Document({ sections: [{ children: widths.map((w) => new Paragraph({ children: [new ImageRun({ type: "png", data: png(w), transformation: { width: 100, height: 50 } })] })) }] }));
  const got = await extractImagesFromFile(doc, "urutan.docx", { maxImages: 10 });
  assert.deepEqual(got.images.map((img) => inspectImage(img.bytes).width), widths.map((w) => 200 + w));

  const sheet = await contactSheet(got.images.slice(0, 4).map((img, i) => ({ bytes: img.bytes, label: String(i + 1) })));
  const info = inspectImage(sheet);
  assert.equal(info.mime, "image/jpeg");
  assert.ok(info.width > 1200 && info.height > 900, `${info.width}x${info.height}`);
  await assert.rejects(contactSheet([]), /1–4/);
});
