/**
 * src/lib/report/headings.ts
 * -----------------------------------------------------------------------------
 * Struktur heading draft laporan ditetapkan lewat kode, bukan dipercayakan ke AI: `##` = bab, `###` = sub-bab,
 * `####` = bagian sub-bab. AI kadang menulis sub-bab sebagai `##`; saat diekspor, tiap sub-bab itu dihitung
 * sebagai bab baru sehingga nomor membesar setelah revisi (8.1, 25.1, 33.1).
 * -----------------------------------------------------------------------------
 */

/** Heading setara bab yang tidak bernomor (bagian depan/belakang). */
export const NON_CHAPTER_RE = /^(daftar pustaka|referensi|bibliograf|lampiran|abstrak|abstract|kata pengantar|ringkasan|daftar isi|daftar gambar|daftar tabel|halaman|lembar|glosarium|daftar singkatan|daftar istilah|pernyataan|persembahan|motto)/i;

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
/** "2.1 Judul", "2.1.3. Judul": minimal dua tingkat angka. */
const SECTION_NUMBER_RE = /^(\d+(?:\.\d+)+)\.?\s+/;
const plain = (text: string) => text.replace(/^\*\*|\*\*$/g, "").trim();
const bare = (text: string) => plain(text).toLowerCase().replace(/^(bab\s+([ivxlc]+|\d+)\b\s*[:.\-\u2013]?\s*|\d+(\.\d+)*\.?\s+)/i, "").trim();

interface Heading { line: number; level: number; text: string; depth: number }

function scan(lines: string[]): Heading[] {
  const out: Heading[] = [];
  let fence = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
    const match = fence ? null : HEADING_RE.exec(line);
    if (match) out.push({ line: index, level: match[1].length, text: plain(match[2]), depth: SECTION_NUMBER_RE.exec(plain(match[2]))?.[1].split(".").length ?? 0 });
  });
  return out;
}

const write = (lines: string[], heading: Heading, level: number, text = heading.text) => { lines[heading.line] = `${"#".repeat(Math.min(level, 6))} ${text}`; };

/**
 * Rapikan heading keluaran AI untuk satu bab (`title`) atau satu bagian bab (`subsection`: mulai dari sub-bab).
 * Hanya heading pertama yang boleh menjadi bab; sisanya selalu di bawahnya.
 */
export function normalizeChapterHeadings(content: string, options: { title: string; subsection?: boolean }): string {
  const lines = content.split("\n");
  const headings = scan(lines);
  if (!headings.length) return content;
  let rest = headings;
  if (options.subsection) {
    // Bagian lanjutan tidak boleh membuka bab baru (model kadang mengulang judul babnya).
    const repeated = headings[0].level <= 2 && !headings[0].depth && bare(headings[0].text) === bare(options.title);
    if (repeated) { lines.splice(headings[0].line, 1); return normalizeChapterHeadings(lines.join("\n").trimStart(), options); }
  } else {
    const first = headings[0];
    if (first.level <= 2 && !first.depth || bare(first.text) === bare(options.title)) {
      write(lines, first, 2);
      rest = headings.slice(1);
    }
    // Judul bab yang diulang tepat di bawahnya dibuang.
    if (rest[0] && rest[0].level <= 2 && bare(rest[0].text) === bare(first.text) && !lines.slice(first.line + 1, rest[0].line).join("").trim()) {
      lines[rest[0].line] = "";
      rest = rest.slice(1);
    }
  }
  const loose = rest.filter((heading) => !heading.depth);
  const shift = Math.max(0, 3 - Math.min(3, ...loose.map((heading) => heading.level)));
  for (const heading of rest) write(lines, heading, heading.depth ? heading.depth + 1 : heading.level + shift);
  return lines.join("\n");
}

/**
 * Pulihkan draft lama: `## 2.1 Judul` di draft yang babnya memakai `##` adalah sub-bab yang salah tingkat.
 * Draft dengan bab `#` (`# BAB I` lalu `## 1.1 ...`) tidak disentuh.
 */
export function repairHeadingLevels(markdown: string): string {
  const lines = markdown.split("\n");
  const headings = scan(lines);
  const tops = headings.filter((heading) => heading.level === 1 && !NON_CHAPTER_RE.test(heading.text));
  const chapters = headings.filter((heading) => heading.level === 2 && !heading.depth && !NON_CHAPTER_RE.test(heading.text));
  if (tops.length > 1 || (tops[0] && /^bab\s+([ivxlc]+|\d+)\b/i.test(tops[0].text)) || !chapters.length) return markdown;
  let changed = false;
  for (const heading of headings) {
    if (heading.level !== 2 || !heading.depth || heading.line < chapters[0].line) continue;
    write(lines, heading, heading.depth + 1);
    changed = true;
  }
  return changed ? lines.join("\n") : markdown;
}

/**
 * Samakan nomor sub-bab di teks draft dengan urutan sebenarnya (2.1, 2.2, ...), sama seperti nomor otomatis di DOCX.
 * Hanya heading yang memang bernomor yang diubah.
 */
export function renumberSections(markdown: string): string {
  const lines = repairHeadingLevels(markdown).split("\n");
  const headings = scan(lines);
  const base = headings.some((heading) => heading.level === 2 && !heading.depth) ? 2 : 1;
  let chapter = 0, section = 0, sub = 0, numbered = false;
  for (const heading of headings) {
    if (heading.level <= base) {
      const isTitle = heading.level < base;
      numbered = !isTitle && !NON_CHAPTER_RE.test(heading.text);
      if (numbered) chapter += 1;
      section = sub = 0;
    } else if (numbered && heading.level === base + 1) {
      section += 1; sub = 0;
      if (heading.depth) write(lines, heading, heading.level, heading.text.replace(SECTION_NUMBER_RE, `${chapter}.${section} `));
    } else if (numbered && heading.level === base + 2 && section) {
      sub += 1;
      if (heading.depth) write(lines, heading, heading.level, heading.text.replace(SECTION_NUMBER_RE, `${chapter}.${section}.${sub} `));
    }
  }
  return lines.join("\n");
}
