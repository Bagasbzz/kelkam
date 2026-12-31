import PptxGenJS from "pptxgenjs";
import JSZip from "jszip";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { deckSchema, FONT_PAIRS, slideAnimation, THEMES } from "./model";
import { SLIDE_HEIGHT, SLIDE_WIDTH, type ImageElement, type ShapeElement, type SlideElement, type TextElement } from "./layout";
import { buildPlan, elementEffect, WORD_FADE_MS, WORD_GAP_MS, type BuildEffect } from "./motion";
import { sceneFor } from "./design";
import { splitForExport } from "./split-slides";
import { isCatalogFont } from "./fonts";
import { FONT_METRICS } from "./font-metrics";
import { parseTtf, toEot } from "./ttf";
import { builtinAssetOf } from "./assets";
import { createHash } from "node:crypto";

export interface PresentationAsset { data: Buffer; mime: "image/png" | "image/jpeg" }
export interface PresentationExportOptions { assets?: Record<string, PresentationAsset> }

// Read only bounded raster headers. No URLs, filesystem access, SVG, or decoding.
function imageDimensions(asset: PresentationAsset): { width: number; height: number } {
  if (!asset || (asset.mime !== "image/png" && asset.mime !== "image/jpeg")) throw new Error("Aset presentasi harus berupa PNG/JPEG.");
  const data = asset.data;
  if (!Buffer.isBuffer(data) || data.length < 24 || data.length > 8 * 1024 * 1024) throw new Error("Aset presentasi harus berupa gambar PNG/JPEG maksimal 8 MB.");
  let width = 0, height = 0;
  if (asset.mime === "image/png" && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && data.toString("ascii", 12, 16) === "IHDR") {
    width = data.readUInt32BE(16); height = data.readUInt32BE(20);
  } else if (asset.mime === "image/jpeg" && data[0] === 0xff && data[1] === 0xd8) {
    for (let offset = 2; offset + 8 < data.length;) {
      if (data[offset++] !== 0xff) break;
      while (data[offset] === 0xff) offset++;
      const marker = data[offset++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > data.length) break;
      const length = data.readUInt16BE(offset);
      if (length < 2 || offset + length > data.length) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) { height = data.readUInt16BE(offset + 3); width = data.readUInt16BE(offset + 5); break; }
      offset += length;
    }
  }
  if (!width || !height || width > 8192 || height > 8192 || width * height > 24_000_000) throw new Error("Aset presentasi PNG/JPEG tidak valid atau dimensinya terlalu besar.");
  return { width, height };
}

/** Server-only entry point. Type, illustration and framing stay native/editable. */
export async function exportDeckPptx(input: unknown, options: PresentationExportOptions = {}): Promise<Buffer> {
  const saved = deckSchema.parse(input);
  // Hanya salinan yang diunduh: isi yang tidak muat 14 pt dipecah ke slide berikutnya, presentasi tersimpan tidak berubah.
  const deck = { ...saved, slides: splitForExport(saved) };
  const palette = THEMES[deck.theme];
  const fonts = deck.design ? FONT_PAIRS[deck.design.fonts] : { heading: palette.headingFont, body: palette.bodyFont };
  const scenes = deck.slides.map((_, index) => sceneFor(deck, index));
  const assets = new Map<string, { asset: PresentationAsset; width: number; height: number }>();
  let assetBytes = 0;
  // Every image the scenes draw (slide art and the deck logo) must be supplied by the caller;
  // built-in design textures ("aset:...") are read from the app's own public folder.
  for (const element of scenes.flatMap((scene) => scene.elements)) {
    if (element.type !== "image" || assets.has(element.fileId)) continue;
    const id = element.fileId;
    const builtin = builtinAssetOf(id);
    if (!builtin && (!options.assets || !Object.hasOwn(options.assets, id))) throw new Error(`Aset gambar slide tidak tersedia: ${id}. Muat aset sebelum mengekspor.`);
    const asset: PresentationAsset = builtin ? { data: await readFile(path.join(PRESENTATION_ASSET_DIR, `${builtin}.png`)), mime: "image/png" } : options.assets![id];
    const dimensions = imageDimensions(asset);
    assetBytes += asset.data.length;
    if (assetBytes > 32 * 1024 * 1024) throw new Error("Total aset presentasi melebihi 32 MB.");
    assets.set(id, { asset, ...dimensions });
  }
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "PRESENTATION_STUDIO", width: SLIDE_WIDTH, height: SLIDE_HEIGHT });
  pptx.layout = "PRESENTATION_STUDIO";
  pptx.author = "KeluhKampus Presentation Studio";
  pptx.subject = "Presentasi dengan elemen native yang dapat diedit";
  pptx.title = deck.title;
  pptx.company = "KeluhKampus";
  pptx.theme = { headFontFace: fonts.heading, bodyFontFace: fonts.body };

  deck.slides.forEach((slide, index) => {
    const page = pptx.addSlide();
    const scene = scenes[index];
    page.background = { color: scene.background };
    scene.elements.forEach((element, elementIndex) => {
      const { x, y, w, h } = element;
      const objectName = `studio-${elementIndex}`;
      if (element.type === "text") {
        const shadow = element.shadow ? { type: "outer" as const, blur: 0, opacity: 1, color: element.shadow.color, offset: Math.hypot(element.shadow.dx, element.shadow.dy) * 72, angle: Math.round((Math.atan2(element.shadow.dy, element.shadow.dx) * 180 / Math.PI + 360) % 360) } : undefined;
        page.addText(textRuns(element), {
          x, y, w, h, objectName, fontFace: element.fontFace, fontSize: element.fontSize,
          color: element.color, bold: element.bold, align: element.align,
          valign: "top", margin: 0, breakLine: false, wrap: true, paraSpaceAfter: 0,
          // Font katalog: spasi baris tepat (poin) agar sama dengan pratinjau, terlepas dari metrik tinggi fontnya.
          ...(isCatalogFont(element.fontFace) ? { lineSpacing: Math.round(element.lineHeight * element.fontSize * 10) / 10 } : { lineSpacingMultiple: element.lineHeight }),
          ...(element.outline ? { outline: { color: element.outline.color, size: element.outline.width } } : {}),
          ...(shadow ? { shadow } : {}),
          ...(element.spacing ? { charSpacing: element.spacing } : {}),
          lang: "id-ID", fit: "none",
        });
      } else if (element.type === "shape") {
        page.addShape(pptx.ShapeType[element.shape === "polygon" ? "rect" : element.shape], {
          x, y, w, h, objectName, fill: { color: element.fill, transparency: Math.round((1 - (element.opacity ?? 1)) * 100) },
          line: { color: element.lineColor ?? element.fill, width: element.lineWidth ?? 0, transparency: element.lineColor ? 0 : 100, ...(element.dash ? { dashType: element.dash === "dot" ? "sysDot" as const : "dash" as const } : {}) },
          ...(element.shape === "roundRect" ? { rectRadius: 0.12 } : {}),
        });
      } else if (element.type === "image") {
        const { asset, width, height } = assets.get(element.fileId)!;
        const scale = Math.min(w / width, h / height);
        const geometry = element.crop === "contain" ? { x: x + (w - width * scale) / 2, y: y + (h - height * scale) / 2, w: width * scale, h: height * scale } : { x, y, w, h };
        page.addImage({ ...geometry, objectName, data: `data:${asset.mime};base64,${asset.data.toString("base64")}`, altText: element.alt, transparency: Math.round((1 - (element.opacity ?? 1)) * 100), ...(element.rotate ? { rotate: element.rotate } : {}) });
      } else {
        page.addShape(pptx.ShapeType.line, { x, y, w, h, objectName, flipV: element.flipV, line: { color: element.color, width: element.lineWidth, transparency: Math.round((1 - (element.opacity ?? 1)) * 100), beginArrowType: "none", endArrowType: "none", ...(element.dash ? { dashType: element.dash === "dot" ? "sysDot" as const : "dash" as const } : {}) } });
      }
    });
    page.addNotes([slide.notes || "Tidak ada catatan pembicara.", ...(slide.source.trim() ? [`Sumber: ${slide.source}`] : [])].join("\n\n"));
  });

  const output = await pptx.write({ outputType: "nodebuffer", compression: true });
  const buffer = Buffer.isBuffer(output) ? output : Buffer.from(output as Uint8Array);
  if (buffer.length > 48 * 1024 * 1024) throw new Error("Ukuran presentasi melampaui batas ekspor.");
  // Only postprocess our own bounded generated ZIP, never a user-supplied archive.
  const zip = await JSZip.loadAsync(buffer);
  if (Object.keys(zip.files).length > 512) throw new Error("Struktur presentasi melampaui batas ekspor.");
  for (let index = 0; index < deck.slides.length; index++) {
    const path = `ppt/slides/slide${index + 1}.xml`;
    let xml = await zip.file(path)!.async("string");
    if (xml.length > 2_000_000) throw new Error("XML slide melampaui batas ekspor.");
    xml = xml.replace(/<p:sp>[\s\S]*?<\/p:sp>/g, (node) => {
      const elementIndex = /name="studio-(\d+)"/.exec(node)?.[1];
      const element = elementIndex === undefined ? undefined : scenes[index].elements[Number(elementIndex)];
      if (element?.type !== "shape") return node;
      let shape = node;
      if (element.shape === "polygon") shape = shape.replace(/<a:prstGeom\b[\s\S]*?<\/a:prstGeom>/, polygonGeometry(element));
      // Isi bentuk ada di <p:spPr> sebelum <a:ln>: garis terbuka tanpa isi, atau gradien linear.
      if (element.open) shape = shape.replace(/(<p:spPr>[\s\S]*?)<a:solidFill>[\s\S]*?<\/a:solidFill>(?=[\s\S]*?<a:ln)/, "$1<a:noFill/>");
      else if (element.gradient) shape = shape.replace(/(<p:spPr>[\s\S]*?)<a:solidFill>[\s\S]*?<\/a:solidFill>(?=[\s\S]*?<a:ln)/, `$1${gradientXml(element)}`);
      return shape;
    });
    xml = xml.replace(/<p:pic>[\s\S]*?<\/p:pic>/g, (node) => {
      const elementIndex = /name="studio-(\d+)"/.exec(node)?.[1];
      const element = elementIndex === undefined ? undefined : scenes[index].elements[Number(elementIndex)];
      if (element?.type !== "image") return node;
      let picture = node;
      if (element.crop === "cover") {
        const dimensions = assets.get(element.fileId)!;
        picture = picture.replace(/<a:stretch>/, `${imageCropXml(element, dimensions.width, dimensions.height)}<a:stretch>`);
      }
      // Framed photos are clipped by the picture geometry itself, so they stay real, replaceable pictures.
      if (element.mask === "ellipse") picture = picture.replace(/<a:prstGeom prst="rect">/, '<a:prstGeom prst="ellipse">');
      else if (element.mask) picture = picture.replace(/<a:prstGeom\b[\s\S]*?<\/a:prstGeom>/, pathGeometry(element.mask));
      // Tekstur abu-abu diwarnai PowerPoint sendiri (duotone), sama dengan filter pratinjau.
      if (element.tint) picture = picture.replace(/<a:blip ([^>]*?)\/>/, `<a:blip $1><a:duotone><a:srgbClr val="${element.tint.dark}"/><a:srgbClr val="${element.tint.light}"/></a:duotone></a:blip>`)
        .replace(/<a:blip ([^>]*?)>(?!<a:duotone>)/, `<a:blip $1><a:duotone><a:srgbClr val="${element.tint.dark}"/><a:srgbClr val="${element.tint.light}"/></a:duotone>`);
      return picture;
    });
    // Animasi (Fase 2): transisi slide per preset + efek masuk per elemen dengan jeda bertahap
    // (judul -> gambar -> poin -> dekorasi), semua otomatis sehingga klik presenter tetap pindah slide.
    const plan = buildPlan(scenes[index], slideAnimation(deck, deck.slides[index]));
    if (plan.transition !== "none" || plan.steps.length) {
      const transition = plan.transition === "none" ? ""
        : `<p:transition spd="med" advClick="1">${plan.transition === "push" ? '<p:push dir="l"/>' : "<p:fade/>"}</p:transition>`;
      const ids = new Map<number, { spid: string; text: boolean }>();
      for (const match of xml.matchAll(/<p:(nvSpPr|nvPicPr)><p:cNvPr id="(\d+)" name="studio-(\d+)"/g)) ids.set(Number(match[3]), { spid: match[2], text: match[1] === "nvSpPr" });
      const targets: EntranceTarget[] = [];
      for (const step of plan.steps) {
        for (const elementIndex of step.elements) {
          const shape = ids.get(elementIndex);
          if (!shape) continue;
          const effect = elementEffect(scenes[index].elements[elementIndex], step.effect);
          targets.push({ ...shape, effect, delayMs: step.delayMs, durationMs: effect === "word" ? WORD_FADE_MS : step.durationMs });
        }
      }
      xml = xml.replace("</p:sld>", `${transition}${timingXml(targets)}</p:sld>`);
    }
    zip.file(path, xml);
  }
  await embedFonts(zip, scenes.flatMap((scene) => scene.elements));
  await dedupeMedia(zip);
  const result = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
  if (result.length > 48 * 1024 * 1024) throw new Error("Ukuran presentasi melampaui batas ekspor.");
  return result;
}

/**
 * Tanam font katalog yang dipakai slide ke dalam PPTX (format .fntdata = EOT tanpa kompresi), supaya
 * PowerPoint menampilkan huruf yang sama dengan pratinjau tanpa pengguna memasang font. File font yang
 * tidak ditemukan dilewati: PowerPoint lalu memakai font pengganti, ekspor tidak gagal.
 */
export const PRESENTATION_FONT_DIR = path.join(process.cwd(), "public", "fonts", "presentasi");
export const PRESENTATION_ASSET_DIR = path.join(process.cwd(), "public", "aset-presentasi");

async function embedFonts(zip: JSZip, elements: readonly SlideElement[]) {
  const wanted = new Map<string, { regular: boolean; bold: boolean }>();
  for (const element of elements) {
    if (element.type !== "text" || !isCatalogFont(element.fontFace)) continue;
    const entry = wanted.get(element.fontFace) ?? { regular: false, bold: false };
    entry[element.bold ? "bold" : "regular"] = true;
    wanted.set(element.fontFace, entry);
  }
  if (!wanted.size) return;
  const list: string[] = [];
  const rels: string[] = [];
  let n = 0;
  for (const [family, use] of wanted) {
    const parts: string[] = [];
    let panose = "";
    for (const style of ["regular", "bold"] as const) {
      if (!use[style]) continue;
      // Gaya tebal memakai file 700 bila ada; bila keluarga hanya punya satu file, file itu dipakai.
      const entry = FONT_METRICS[style === "bold" ? `${family}|b` : family] ?? FONT_METRICS[style === "bold" ? family : `${family}|b`];
      if (!entry) continue;
      let data: Buffer;
      try { data = await readFile(path.join(PRESENTATION_FONT_DIR, entry.file)); } catch { continue; }
      const info = parseTtf(data);
      panose ||= Buffer.from(info.panose).toString("hex").toUpperCase();
      n++;
      zip.file(`ppt/fonts/font${n}.fntdata`, toEot(data, info));
      rels.push(`<Relationship Id="rIdFont${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font${n}.fntdata"/>`);
      parts.push(`<p:${style} r:id="rIdFont${n}"/>`);
    }
    if (parts.length) list.push(`<p:embeddedFont><p:font typeface="${family}" panose="${panose}" pitchFamily="2" charset="0"/>${parts.join("")}</p:embeddedFont>`);
  }
  if (!list.length) return;
  const types = await zip.file("[Content_Types].xml")!.async("string");
  if (!types.includes('Extension="fntdata"')) zip.file("[Content_Types].xml", types.replace(/(<Types[^>]*>)/, `$1<Default Extension="fntdata" ContentType="application/x-fontdata"/>`));
  const relsPath = "ppt/_rels/presentation.xml.rels";
  zip.file(relsPath, (await zip.file(relsPath)!.async("string")).replace("</Relationships>", `${rels.join("")}</Relationships>`));
  let presentation = await zip.file("ppt/presentation.xml")!.async("string");
  presentation = presentation.replace(/<p:presentation\b/, '<p:presentation embedTrueTypeFonts="1"');
  presentation = presentation.replace(/(<p:notesSz\b[^>]*\/>)/, `$1<p:embeddedFontLst>${list.join("")}</p:embeddedFontLst>`);
  zip.file("ppt/presentation.xml", presentation);
}

function polygonGeometry(element: ShapeElement): string {
  return pathGeometry(element.points!, !element.open);
}

function pathGeometry(points: readonly (readonly [number, number])[], closed = true): string {
  const point = ([x, y]: readonly [number, number]) => `<a:pt x="${Math.round(x * 100000)}" y="${Math.round(y * 100000)}"/>`;
  return `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="100000" h="100000"${closed ? "" : ' fill="none"'}><a:moveTo>${point(points[0])}</a:moveTo>${points.slice(1).map((p) => `<a:lnTo>${point(p)}</a:lnTo>`).join("")}${closed ? "<a:close/>" : ""}</a:path></a:pathLst></a:custGeom>`;
}

function gradientXml(element: ShapeElement): string {
  const from = Math.round((element.opacity ?? 1) * 100000), to = Math.round((element.gradient!.toOpacity ?? 1) * 100000);
  return `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:srgbClr val="${element.fill}"><a:alpha val="${from}"/></a:srgbClr></a:gs><a:gs pos="100000"><a:srgbClr val="${element.gradient!.to}"><a:alpha val="${to}"/></a:srgbClr></a:gs></a:gsLst><a:lin ang="${Math.round(((element.gradient!.angle % 360) + 360) % 360 * 60000)}" scaled="0"/></a:gradFill>`;
}

/**
 * Satu teks = satu paragraf; PowerPoint sendiri yang membungkus barisnya sehingga mudah diedit. Dulu tiap baris hasil
 * pembungkusan menjadi paragraf terpisah. Judul dua warna dikirim sebagai dua run dalam paragraf yang sama.
 */
function textRuns(element: TextElement): string | { text: string; options: { color: string } }[] {
  const words = element.text.split(/\s+/u).filter(Boolean);
  if (!element.accent) return words.join(" ");
  const head = words.slice(0, element.accent.from).join(" "), tail = words.slice(element.accent.from).join(" ");
  return [...(head ? [{ text: tail ? `${head} ` : head, options: { color: element.color } }] : []), ...(tail ? [{ text: tail, options: { color: element.accent.color } }] : [])];
}

/**
 * Tekstur yang sama dipakai di banyak slide; pptxgenjs menyimpan salinan per gambar. Satukan file media
 * yang isinya identik agar ukuran PPTX tidak membengkak.
 */
async function dedupeMedia(zip: JSZip) {
  const seen = new Map<string, string>();
  const replace = new Map<string, string>();
  for (const name of Object.keys(zip.files).filter((file) => file.startsWith("ppt/media/") && !zip.files[file].dir).sort()) {
    const data = await zip.file(name)!.async("nodebuffer");
    const key = createHash("sha1").update(data).digest("hex");
    const first = seen.get(key);
    if (first) { replace.set(name.slice(4), first.slice(4)); zip.remove(name); } else seen.set(key, name);
  }
  if (!replace.size) return;
  for (const rels of Object.keys(zip.files).filter((file) => /^ppt\/(slides|slideLayouts|slideMasters)\/_rels\/.*\.rels$/.test(file))) {
    let xml = await zip.file(rels)!.async("string");
    let changed = false;
    xml = xml.replace(/Target="\.\.\/(media\/[^"]+)"/g, (match, target: string) => {
      const next = replace.get(target);
      if (!next) return match;
      changed = true;
      return `Target="../${next}"`;
    });
    if (changed) zip.file(rels, xml);
  }
}

function imageCropXml(element: ImageElement, width: number, height: number): string {
  const imageRatio = width / height, boxRatio = element.w / element.h;
  const horizontal = imageRatio > boxRatio ? Math.round((1 - boxRatio / imageRatio) * 50000) : 0;
  const vertical = imageRatio < boxRatio ? Math.round((1 - imageRatio / boxRatio) * 50000) : 0;
  return `<a:srcRect l="${horizontal}" r="${horizontal}" t="${vertical}" b="${vertical}"/>`;
}

interface EntranceTarget { spid: string; text: boolean; effect: BuildEffect; delayMs: number; durationMs: number }

/** Efek masuk PowerPoint per jenis: presetID/subtype + perilaku, mengikuti XML yang ditulis PowerPoint sendiri. */
const ENTRANCE: Record<BuildEffect, { preset: number; subtype: number }> = {
  fade: { preset: 10, subtype: 0 },
  word: { preset: 10, subtype: 0 },
  rise: { preset: 42, subtype: 0 }, // Float In (naik)
  zoom: { preset: 53, subtype: 16 }, // Zoom (membesar + memudar)
  pop: { preset: 53, subtype: 16 }, // Zoom dengan pantulan kecil (melewati ukuran asli lalu kembali)
  wipe: { preset: 22, subtype: 8 }, // Wipe dari kiri
};

function timingXml(targets: readonly EntranceTarget[]): string {
  if (!targets.length) return "";
  // Satu click group otomatis (delay indefinite + onBegin) berisi efek withEffect dengan delay bertahap.
  // Pembungkus click group, effect group, dan bldLst wajib ada: tanpa itu Office mengabaikan timing.
  let id = 5;
  const target = (spid: string) => `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`;
  const tav = (tm: number, value: string) => `<p:tav tm="${tm}"><p:val>${value}</p:val></p:tav>`;
  const str = (value: string) => `<p:strVal val="${value}"/>`;
  const anim = (spid: string, dur: number, attr: string, frames: string) =>
    `<p:anim calcmode="lin" valueType="num"><p:cBhvr><p:cTn id="${id++}" dur="${dur}" fill="hold"/>${target(spid)}<p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst>${frames}</p:tavLst></p:anim>`;
  const fade = (spid: string, dur: number, filter = "fade") => `<p:animEffect transition="in" filter="${filter}"><p:cBhvr><p:cTn id="${id++}" dur="${dur}"/>${target(spid)}</p:cBhvr></p:animEffect>`;
  const effects = targets.map(({ spid, effect, delayMs, durationMs }) => {
    const dur = Math.round(durationMs);
    const { preset, subtype } = ENTRANCE[effect];
    const effectId = id++;
    const visible = `<p:set><p:cBhvr><p:cTn id="${id++}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>${target(spid)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to>${str("visible")}</p:to></p:set>`;
    let behaviors = "";
    if (effect === "fade" || effect === "word") behaviors = fade(spid, dur);
    else if (effect === "wipe") behaviors = fade(spid, dur, "wipe(left)");
    else if (effect === "rise") {
      behaviors = fade(spid, dur)
        + anim(spid, dur, "ppt_x", tav(0, str("#ppt_x")) + tav(100000, str("#ppt_x")))
        + anim(spid, dur, "ppt_y", tav(0, str("#ppt_y+.1")) + tav(100000, str("#ppt_y")));
    } else {
      // zoom: 0 -> ukuran asli; pop: 0 -> 112% -> ukuran asli (memantul).
      const frames = (attr: string) => tav(0, '<p:fltVal val="0"/>') + (effect === "pop" ? tav(70000, str(`#${attr}*1.12`)) : "") + tav(100000, str(`#${attr}`));
      behaviors = anim(spid, dur, "ppt_w", frames("ppt_w")) + anim(spid, dur, "ppt_h", frames("ppt_h")) + fade(spid, Math.min(dur, 400));
    }
    // Ketik: teks muncul per kata (PowerPoint "Animate text: By word").
    const iterate = effect === "word" ? `<p:iterate type="wd"><p:tmAbs val="${WORD_GAP_MS}"/></p:iterate>` : "";
    return `<p:par><p:cTn id="${effectId}" presetID="${preset}" presetClass="entr" presetSubtype="${subtype}" fill="hold" grpId="0" nodeType="withEffect"><p:stCondLst><p:cond delay="${Math.round(delayMs)}"/></p:stCondLst>${iterate}<p:childTnLst>${visible}${behaviors}</p:childTnLst></p:cTn></p:par>`;
  }).join("");
  // bldP hanya untuk bentuk/teks (p:sp); PowerPoint tidak menulisnya untuk gambar.
  const bld = targets.filter((item) => item.text).map(({ spid }) => `<p:bldP spid="${spid}" grpId="0" animBg="1"/>`).join("");
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${effects}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${bld ? `<p:bldLst>${bld}</p:bldLst>` : ""}</p:timing>`;
}

