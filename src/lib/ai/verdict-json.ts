/**
 * src/lib/ai/verdict-json.ts
 * -----------------------------------------------------------------------------
 * Parse vonis JSON auditor AI ({"vonis","ringkasan","masalah":[...]}) yang dipakai auditor
 * Laporan (final-review.ts) dan auditor Presentasi (deck-review.ts). Tanpa dependensi agar
 * modul Presentasi tidak ikut memuat modul Laporan.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Ambil nilai string JSON `"kunci":"..."` dari teks yang mungkin tidak utuh. */
function salvageString(source: string, key: string): string | undefined {
  const match = source.match(new RegExp(`"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`));
  if (!match) return undefined;
  try {
    return JSON.parse(match[1]) as string;
  } catch {
    return undefined;
  }
}

/**
 * Selamatkan jawaban yang terpotong (mis. finish_reason=length): ambil vonis, ringkasan,
 * dan setiap objek temuan di "masalah" yang sudah tertutup lengkap. Temuan yang terpotong dibuang.
 * null bila tidak ada satu pun temuan lengkap (tanpa temuan, vonis terpotong tidak bisa dipercaya).
 */
function salvageVerdictJson(source: string): Record<string, unknown> | null {
  const array = /"masalah"\s*:\s*\[/.exec(source);
  if (!array) return null;
  const issues: unknown[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objectStart = -1;
  for (let i = array.index + array[0].length; i < source.length; i++) {
    const char = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") inString = true;
    else if (char === "{") {
      if (depth === 0) objectStart = i;
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0 && objectStart >= 0) {
        try {
          issues.push(JSON.parse(source.slice(objectStart, i + 1)));
        } catch {
          // Objek rusak: lewati, lanjut ke objek berikutnya.
        }
        objectStart = -1;
      }
      if (depth < 0) break;
    } else if (char === "]" && depth === 0) break;
  }
  const complete = issues.filter(isRecord);
  if (!complete.length) return null;
  const vonis = /"vonis"\s*:\s*"(lulus|perbaiki)"/i.exec(source)?.[1]?.toLowerCase();
  return { vonis, ringkasan: salvageString(source, "ringkasan") ?? "", masalah: complete };
}

/** Parse vonis JSON auditor; `truncated` = JSON tidak utuh dan hanya sebagian temuan yang diselamatkan. */
export function parseVerdictJson(raw: string): { data: Record<string, unknown>; truncated: boolean } | null {
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  if (start < 0) return null;
  const end = cleaned.lastIndexOf("}");
  if (end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
      if (isRecord(parsed)) return { data: parsed, truncated: false };
    } catch {
      // Lanjut ke penyelamatan di bawah.
    }
  }
  const salvaged = salvageVerdictJson(cleaned.slice(start));
  return salvaged ? { data: salvaged, truncated: true } : null;
}

/** Keterangan singkat jawaban auditor untuk log (penyebab gagal parse). */
export function describeAnswer(content: string, finishReason: unknown, completionTokens: unknown) {
  const preview = content.replace(/\s+/g, " ").trim().slice(0, 200);
  return `finish_reason=${typeof finishReason === "string" ? finishReason : "?"}, ${typeof completionTokens === "number" ? `${completionTokens} token output, ` : ""}${content.length} karakter, awal: "${preview}"`;
}
