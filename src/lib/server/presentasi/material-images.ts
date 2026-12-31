/**
 * src/lib/server/presentasi/material-images.ts
 * -----------------------------------------------------------------------------
 * Gambar yang tertanam di bahan (DOCX/PPTX/PDF/ZIP): logo kampus di sampul, diagram
 * (activity, use case, flowchart, ERD), dan tangkapan layar. Disimpan sebagai file milik
 * pengguna agar bisa dipakai di slide dan diekspor ke PPTX. Hanya PNG/JPEG; EMF/WMF dilewati.
 * Keterangan gambar DOCX ("Gambar 3.2 Activity Diagram ...") ikut dibaca agar AI dan pengguna
 * tahu isi tiap gambar.
 */
import JSZip from "jszip";
import { extractImagesFromFile, type ExtractedImage } from "@/lib/server/extract-text";
import { inspectImage, toVisionImage } from "@/lib/server/image-convert";
import { readUpload, saveUpload } from "@/lib/storage/upload";
import { MAX_MATERIAL_FILE_BYTES, MAX_MATERIAL_IMAGE_BYTES } from "@/lib/file-limits";
import { MAX_MATERIAL_IMAGES } from "./state";
import { LOGO_MARKER } from "@/lib/presentation/document-figures";

export { LOGO_MARKER };
/** Ukuran gambar yang disimpan untuk slide. Foto lebih besar (s.d. 15 MB) diperkecil, bukan dibuang. */
const MAX_BYTES = 4 * 1024 * 1024;
/** Sisi terpanjang foto besar setelah diperkecil; cukup tajam untuk slide layar penuh. */
const SLIDE_MAX_SIDE = 2048;
/** Baris keterangan gambar di laporan Indonesia/Inggris. */
const CAPTION = /^(gambar|gbr\.?|figure|fig\.?|diagram|tabel|table)\s*[\dIVXL]+([.\-]\d+)*\b/i;
/** Aset kode di ZIP (ikon, launcher, gambar build) bukan bahan presentasi. */
const CODE_ASSET = /(^|\/)(node_modules|build|dist|\.dart_tool|\.gradle|Pods|vendor|mipmap[^/]*|drawable[^/]*|res\/values|Assets\.xcassets)\/|icon|launcher|favicon|splash/i;
/** Nama file yang menandakan diagram atau tangkapan layar di ZIP. */
const FIGURE_NAME = /diagram|flow|erd|use[-_ ]?case|activity|aktivitas|sequence|class|uml|arsitektur|architecture|wireframe|mockup|screenshot|tampilan|layar|ss[-_]/i;

export interface MaterialImage { fileId: string; title: string; logo?: boolean }

/** Urutan dokumen: image1, image2, ... (urutan nama ZIP tidak selalu numerik). */
function order(path: string) {
  const match = /(\d+)\.\w+$/.exec(path);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

const decodeXml = (value: string) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/**
 * Keterangan gambar DOCX per file media ("word/media/image3.png" → "Gambar 3.2 Activity Diagram Login").
 * Keterangan dicari di paragraf gambar, dua paragraf sesudahnya, lalu satu paragraf sebelumnya.
 */
export async function docxCaptions(buffer: Buffer): Promise<Map<string, string>> {
  const captions = new Map<string, string>();
  const zip = await JSZip.loadAsync(buffer);
  const document = await zip.file("word/document.xml")?.async("string");
  const rels = await zip.file("word/_rels/document.xml.rels")?.async("string");
  if (!document || !rels) return captions;
  const targets = new Map<string, string>();
  for (const [tag] of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]+)"/.exec(tag)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(tag)?.[1];
    if (id && target) targets.set(id, `word/${target.replace(/^\/?word\//, "").replace(/^\.\//, "")}`);
  }
  const paragraphs = [...document.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)].map(([value]) => value);
  const text = (paragraph = "") => decodeXml([...paragraph.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1]).join("")).replace(/\s+/g, " ").trim();
  paragraphs.forEach((paragraph, i) => {
    const embeds = [...paragraph.matchAll(/r:embed="([^"]+)"/g)].map((match) => match[1]);
    if (!embeds.length) return;
    const caption = [text(paragraph), text(paragraphs[i + 1]), text(paragraphs[i + 2]), text(paragraphs[i - 1])].find((value) => CAPTION.test(value));
    if (!caption) return;
    for (const id of embeds) {
      const target = targets.get(id);
      if (target && !captions.has(target)) captions.set(target, caption.slice(0, 150));
    }
  });
  return captions;
}

/** Path media di dalam dokumen ("laporan.docx::word/media/image1.png" → "word/media/image1.png"). */
const mediaPath = (path: string) => path.split("::").pop() ?? path;

interface Candidate { image: ExtractedImage; index: number; width: number; height: number; caption?: string }

/** Judul yang menjelaskan isi gambar; keterangan dokumen didahulukan. */
function imageTitle(item: Candidate, n: number, fileName: string, zip: boolean, logo: boolean) {
  const source = fileName.slice(0, 100);
  if (logo) return `Gambar ${n} dari ${source} ${LOGO_MARKER}`;
  if (item.caption) return `${item.caption} (dari ${source})`;
  if (item.image.page) return `Gambar hal. ${item.image.page} dari ${source}`;
  if (zip) return `Gambar ${mediaPath(item.image.path).slice(-80)} dari ${source}`;
  return `Gambar ${n} dari ${source}`;
}

export async function extractMaterialImages(ownerId: string, fileId: string, fileName: string): Promise<MaterialImage[]> {
  const zip = /\.zip$/i.test(fileName);
  if (!zip && !/\.(docx|pptx|pdf)$/i.test(fileName)) return [];
  const buffer = await readUpload(fileId, ownerId).catch(() => null);
  if (!buffer) return [];
  // Jatah total mengikuti batas file bahan (100 MB): dulu 40 MB sehingga DOCX penuh foto hanya terbaca sebagian.
  const { images } = await extractImagesFromFile(buffer, fileName, zip
    ? { maxImages: 150, maxPdfPages: 60, maxTotalBytes: MAX_MATERIAL_FILE_BYTES }
    : { maxImages: 150, maxPdfPages: 60, maxTotalBytes: MAX_MATERIAL_FILE_BYTES });
  const captions = /\.docx$/i.test(fileName) ? await docxCaptions(buffer).catch(() => new Map<string, string>()) : new Map<string, string>();

  const measured: Candidate[] = images
    .filter((image) => (image.mime === "image/png" || image.mime === "image/jpeg") && image.bytes.length >= 1024 && image.bytes.length <= MAX_MATERIAL_IMAGE_BYTES)
    .filter((image) => !zip || !CODE_ASSET.test(mediaPath(image.path)))
    // DOCX sudah berurutan sesuai dokumen (extractImagesFromFile); nomor nama file hanya untuk PPTX.
    .map((image, i) => ({ image, rank: /\.pdf#/i.test(image.path) || zip || /\.docx$/i.test(fileName) ? i : order(image.path) }))
    .sort((a, b) => a.rank - b.rank)
    .flatMap(({ image }, index) => {
      try {
        const { width, height } = inspectImage(image.bytes);
        return [{ image, index, width, height, caption: captions.get(mediaPath(image.path)) }];
      } catch { return []; }
    })
    // Ikon dan garis hias bukan bahan slide.
    .filter((item) => Math.min(item.width, item.height) >= (zip ? 200 : 48));

  // A campus logo is usually one of the first, roughly square, modest-size, uncaptioned pictures on the cover.
  const logoAt = zip ? -1 : measured.findIndex((item, i) => {
    const ratio = item.width / Math.max(item.height, 1);
    return i < 3 && !item.caption && ratio >= 0.5 && ratio <= 2.2 && Math.max(item.width, item.height) <= 2000;
  });
  // Bila gambar lebih banyak dari batas: logo, lalu gambar berketerangan atau bernama diagram, lalu sisanya; urutan dokumen tetap.
  const priority = (item: Candidate, i: number) => i === logoAt ? 0 : item.caption || (zip && FIGURE_NAME.test(mediaPath(item.image.path))) ? 1 : 2;
  const chosen = measured.map((item, i) => ({ item, i, p: priority(item, i) }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .slice(0, MAX_MATERIAL_IMAGES)
    .sort((a, b) => a.i - b.i);

  const out: MaterialImage[] = [];
  const base = fileName.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 40) || "bahan";
  for (const [n, { item, i }] of chosen.entries()) {
    const logo = i === logoAt;
    try {
      // Foto kamera biasanya 4–10 MB; dulu langsung dibuang sehingga "gambarnya tidak masuk semua".
      let { bytes, mime } = item.image;
      if (bytes.length > MAX_BYTES) ({ bytes, mime } = await toVisionImage(bytes, SLIDE_MAX_SIDE));
      if (bytes.length > MAX_BYTES) continue;
      const saved = await saveUpload({ ownerId, buffer: bytes, originalName: `${base}-gambar-${n + 1}.${mime === "image/png" ? "png" : "jpg"}`, mime });
      out.push({ fileId: saved.id, title: imageTitle(item, n + 1, fileName, zip, logo).slice(0, 200), ...(logo ? { logo: true } : {}) });
    } catch { /* An image that cannot be stored is skipped. */ }
  }
  return out;
}
