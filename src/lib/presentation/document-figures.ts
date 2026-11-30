/**
 * src/lib/presentation/document-figures.ts
 * -----------------------------------------------------------------------------
 * Gambar dari dokumen/laporan pengguna (diagram, flowchart, tangkapan layar, foto) yang bisa
 * dipasang ke slide tanpa biaya AI. Dipakai server (validasi, penempatan) dan UI (pilihan gambar).
 */

/** Penanda judul gambar yang diduga logo kampus; logo dipakai di desain, bukan sebagai gambar isi. */
export const LOGO_MARKER = "(kemungkinan logo kampus)";

export interface DocumentFigure { fileId: string; title: string }

interface FigureSources {
  source?: { figures?: readonly { fileId: string; title: string }[] } | null;
  materials?: readonly { fileId: string; title: string; fileName: string; images?: readonly { fileId: string; title: string; logo?: boolean }[] }[] | null;
}

/** Gambar lampiran pengguna selain logo: gambar/diagram laporan, gambar di dokumen bahan, dan file gambar bahan. */
export function documentFigures(state: FigureSources): DocumentFigure[] {
  const out: DocumentFigure[] = [];
  const seen = new Set<string>();
  const add = (fileId: string, title: string) => { if (!seen.has(fileId)) { seen.add(fileId); out.push({ fileId, title }); } };
  for (const figure of state.source?.figures ?? []) if (!figure.title.includes(LOGO_MARKER)) add(figure.fileId, figure.title);
  for (const material of state.materials ?? []) {
    if (/\.(png|jpe?g)$/i.test(material.fileName)) add(material.fileId, material.title);
    for (const image of material.images ?? []) if (!image.logo) add(image.fileId, image.title);
  }
  return out;
}

/** Keterangan gambar tanpa nama file asal: "Gambar 3.2 Activity Diagram Login (dari x.docx)" → "Gambar 3.2 Activity Diagram Login". */
export function figureCaption(title: string) {
  return title.replace(/^Diagram:\s*/i, "").replace(/\s*\(dari [^)]*\)\s*$/i, "").trim().slice(0, 220) || "Gambar dari dokumen";
}

/** Judul slide dari keterangan: nomor gambar dibuang ("Gambar 3.2 Activity Diagram Login" → "Activity Diagram Login"). */
export function figureSlideTitle(title: string) {
  const caption = figureCaption(title);
  const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1, 120);
  // Gambar dari ZIP: nama file sering menjelaskan isinya ("activity_login.png" → "Activity login").
  const file = /^gambar\s+(?:\S*\/)?([^/\s]+)\.(png|jpe?g)\s+dari\s/i.exec(caption);
  if (file) return capitalize(file[1].replace(/[-_]+/g, " ").trim()) || "Gambar dari dokumen";
  if (/^gambar\s+(hal\.\s*\d+|\d+)\s+dari\s/i.test(caption)) return "Gambar dari dokumen";
  const stripped = caption.replace(/^(gambar|gbr\.?|figure|fig\.?|tabel|table)\s*[\dIVXL]+([.\-]\d+)*\s*[.:]?\s*/i, "").trim();
  return stripped ? capitalize(stripped) : "Gambar dari dokumen";
}

/** Keterangan yang layak tampil di bawah gambar (nama file ZIP diganti judul yang terbaca). */
export function figureDisplayCaption(title: string) {
  return /^gambar\s+\S+\.(png|jpe?g)\s+dari\s/i.test(figureCaption(title)) ? figureSlideTitle(title) : figureCaption(title);
}
