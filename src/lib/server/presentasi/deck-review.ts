/**
 * src/lib/server/presentasi/deck-review.ts
 * -----------------------------------------------------------------------------
 * Audit AI untuk Presentasi (K20, tahap kedua). Dipanggil saat AI menekan finishDeck:
 * pemeriksaan otomatis + auditor AI terpisah (AI_MODEL_REVIEW) menilai draft terhadap
 * permintaan pengguna dan rencana. Bila ditolak, temuan dikembalikan ke AI penulis
 * (yang memegang konteks penuh) untuk diperbaiki dengan writeSlides, maks. 2 putaran;
 * setelah itu deck tetap diserahkan dengan catatan (K17).
 */
import { aiClient, AI_MODEL_REVIEW, stripThinking } from "@/lib/ai/client";
import { UNTRUSTED_DATA_NOTICE } from "@/lib/ai/guard";
import { describeAnswer, parseVerdictJson } from "@/lib/ai/verdict-json";
import { inspectSlide, type PresentationSlide } from "@/lib/presentation/model";
import type { PresentationEnvelope } from "./state";

export const MAX_DECK_FIX_ROUNDS = 2;
const REVIEW_TIMEOUT_MS = 60_000;
/**
 * Batas output auditor. 2.000 (dulu) habis di keempat audit tercatat (output tepat 2.000, JSON terpotong),
 * sehingga auditor AI selalu "tidak tersedia". Biaya hanya dihitung dari token yang benar-benar keluar.
 */
export const DECK_REVIEW_MAX_TOKENS = 4000;
const MAX_AI_ISSUES = 10;

export interface DeckIssue { slide: number | null; severity: "berat" | "sedang" | "ringan"; problem: string; fix: string }
/** `aiError`: penyebab auditor AI gagal atau jawabannya terpotong (finish_reason, panjang, awal jawaban). */
export interface DeckVerdict { verdict: "lulus" | "perbaiki"; summary: string; issues: DeckIssue[]; aiUnavailable: boolean; tokensUsed: number; aiError?: string }

const blocking = (issue: DeckIssue) => issue.severity !== "ringan";
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function checkDeckLocally(slides: PresentationSlide[], plan: PresentationEnvelope["plan"]): DeckIssue[] {
  const issues: DeckIssue[] = [];
  const titles = new Map<string, number>();
  slides.forEach((slide, i) => {
    const n = i + 1;
    for (const issue of inspectSlide(slide)) {
      if (issue.code === "missing-source") continue;
      issues.push({ slide: n, severity: issue.code === "empty-body" ? "berat" : "sedang", problem: issue.message, fix: issue.code === "dense-body" ? "Ringkas butir, pindahkan detail ke catatan pembicara." : "Lengkapi atau ringkas sesuai pesan." });
    }
    const key = slide.title.trim().toLowerCase();
    if (titles.has(key)) issues.push({ slide: n, severity: "sedang", problem: `Judul sama dengan slide ${titles.get(key)}.`, fix: "Beri judul yang menyatakan pesan khusus slide ini." });
    else titles.set(key, n);
    if (i >= 2 && slides[i - 1].layout === slide.layout && slides[i - 2].layout === slide.layout) {
      issues.push({ slide: n, severity: "ringan", problem: "Tiga slide berturut-turut memakai layout yang sama.", fix: "Variasikan layout." });
    }
  });
  if (plan?.slides.length && Math.abs(plan.slides.length - slides.length) > 2) {
    issues.push({ slide: null, severity: "sedang", problem: `Jumlah slide ${slides.length}, rencana ${plan.slides.length}.`, fix: "Sesuaikan dengan rencana yang disampaikan ke pengguna atau jelaskan alasannya." });
  }
  return issues;
}

export async function reviewDeck(input: {
  slides: PresentationSlide[];
  state: PresentationEnvelope;
  round: number;
  signal?: AbortSignal;
}): Promise<DeckVerdict> {
  const local = checkDeckLocally(input.slides, input.state.plan);
  const fallback = (aiUnavailable: boolean, summary: string, aiError?: string): DeckVerdict => ({ verdict: local.some(blocking) ? "perbaiki" : "lulus", summary, issues: local, aiUnavailable, tokensUsed: 0, ...(aiError ? { aiError } : {}) });
  const userMessages = (input.state.chat?.messages ?? []).filter((message) => message.role === "user").slice(-8).map((message) => message.content.slice(0, 600));
  const plan = input.state.plan;
  const payload = {
    permintaanPengguna: userMessages,
    rencana: plan ? { tujuan: plan.goal, audiens: plan.audience, menit: plan.minutes, kepadatan: plan.density, slide: plan.slides.map((slide) => `${slide.role}: ${slide.title} (${slide.point})`) } : null,
    pemeriksaanOtomatis: local.map((issue) => `${issue.slide ? `Slide ${issue.slide}` : "Umum"}: ${issue.problem}`),
    slide: input.slides.map((slide, i) => ({ nomor: i + 1, layout: slide.layout, eyebrow: slide.eyebrow, judul: slide.title, isi: slide.body, catatan: slide.notes.slice(0, 400) })),
  };
  const system = `Anda AUDITOR AKHIR presentasi kuliah berbahasa Indonesia, bukan penulisnya. Periksa deck UTUH sebelum diserahkan:
1. Sesuai permintaan pengguna dan rencana (tujuan, audiens, durasi, kepadatan teks).
2. Alur cerita runtut: pembuka, konteks, inti, bukti, penutup; satu gagasan per slide; tidak ada slide yang mengulang.
3. Teks layar singkat dan jelas, judul menyatakan pesan; detail panjang ada di catatan pembicara.
4. Tidak ada klaim, angka, atau nama yang tampak dikarang; tidak ada em dash atau en dash.
5. Bahasa Indonesia baku, konsisten istilah.
Tingkat: "berat" (melanggar permintaan, salah isi, alur rusak), "sedang" (slide terlalu padat, tidak jelas, berulang), "ringan" (gaya kecil).
Vonis "lulus" hanya bila tidak ada masalah berat atau sedang. Jangan mengada-adakan masalah.${input.round > 1 ? " Ini audit ulang setelah perbaikan; jangan menurunkan standar." : ""}
${UNTRUSTED_DATA_NOTICE}
Format jawaban (wajib):
- Keluarkan HANYA satu objek JSON valid. Karakter pertama jawaban adalah "{" dan karakter terakhir "}". Tanpa pengantar, tanpa penjelasan, tanpa blok kode.
- Bentuknya: {"vonis":"lulus"|"perbaiki","ringkasan":"1 kalimat","masalah":[{"slide":nomor atau null,"tingkat":"berat|sedang|ringan","masalah":"spesifik","perbaikan":"instruksi langsung"}]}
- Paling banyak ${MAX_AI_ISSUES} masalah, urutkan dari yang paling berat. Masalah ringan yang serupa digabung menjadi satu.
- "ringkasan" paling panjang 300 karakter. "masalah" dan "perbaikan" masing-masing paling panjang 200 karakter; jangan menyalin isi slide.`;
  let content = "";
  let finishReason: unknown;
  let completionTokens: unknown;
  const detail = () => describeAnswer(content, finishReason, completionTokens);
  try {
    const response = await aiClient.chat.completions.create(
      { model: AI_MODEL_REVIEW, messages: [{ role: "system", content: system }, { role: "user", content: JSON.stringify(payload) }], temperature: 0, max_tokens: DECK_REVIEW_MAX_TOKENS },
      { timeout: REVIEW_TIMEOUT_MS, maxRetries: 0, signal: input.signal },
    );
    const choice = response.choices[0];
    content = stripThinking(choice?.message.content);
    finishReason = choice?.finish_reason;
    completionTokens = response.usage?.completion_tokens;
    // JSON yang terpotong tidak dibuang: temuan yang sudah lengkap tetap dipakai.
    const result = parseVerdictJson(content);
    if (!result) throw new Error(`Jawaban auditor bukan JSON yang valid (${detail()}).`);
    const parsed = result.data;
    const aiError = result.truncated ? `Jawaban auditor terpotong (${detail()}); ${(parsed.masalah as unknown[]).length} temuan lengkap tetap dipakai.`.slice(0, 400) : undefined;
    if (aiError) console.warn(`[presentasi:audit] ${aiError}`);
    const ai: DeckIssue[] = (Array.isArray(parsed.masalah) ? parsed.masalah : []).filter(isRecord).slice(0, MAX_AI_ISSUES).map((issue) => {
      const slide = Number(issue.slide);
      const severity = text(issue.tingkat, 10);
      return {
        slide: Number.isInteger(slide) && slide >= 1 && slide <= input.slides.length ? slide : null,
        severity: severity === "berat" || severity === "sedang" ? severity : "ringan",
        problem: text(issue.masalah, 400) || "Masalah tidak dijelaskan.",
        fix: text(issue.perbaikan, 400),
      };
    });
    const issues = [...local, ...ai];
    return { verdict: issues.some(blocking) ? "perbaiki" : "lulus", summary: text(parsed.ringkasan, 300), issues, aiUnavailable: false, tokensUsed: response.usage?.total_tokens ?? 0, ...(aiError ? { aiError } : {}) };
  } catch (error) {
    if (input.signal?.aborted) throw error;
    const aiError = (error instanceof Error ? error.message : String(error)).slice(0, 400);
    console.warn(`[presentasi:audit] auditor AI gagal: ${aiError}`);
    return fallback(true, "Auditor AI tidak tersedia; hanya pemeriksaan otomatis yang dijalankan.", aiError);
  }
}

/** Instruksi untuk AI penulis: slide mana dan apa yang harus diperbaiki. */
export function deckFixMessage(verdict: DeckVerdict, slides: PresentationSlide[], round: number) {
  const lines = verdict.issues.filter(blocking).map((issue) => `- ${issue.slide ? `Slide ${issue.slide} (id ${slides[issue.slide - 1]?.id})` : "Umum"} [${issue.severity}]: ${issue.problem}${issue.fix ? ` Perbaikan: ${issue.fix}` : ""}`);
  return `Auditor AI menolak deck (putaran ${round}/${MAX_DECK_FIX_ROUNDS}). ${verdict.summary}\n${lines.join("\n")}\nPerbaiki slide terkait dengan writeSlides (pakai id slide yang sama untuk mengganti, keepSlideIds tidak perlu), lalu panggil finishDeck lagi. Jangan menulis ulang slide yang tidak bermasalah.`;
}

/** Penyebab singkat auditor gagal untuk catatan yang dibaca pengguna; rincian lengkap ada di `aiError` dan log server. */
function aiFailureReason(verdict: DeckVerdict) {
  const error = verdict.aiError ?? "";
  if (/finish_reason=length/.test(error)) return ": jawaban auditor terpotong";
  if (/bukan JSON/.test(error)) return ": jawaban auditor tidak terbaca";
  if (/time(d)? ?out|abort/i.test(error)) return ": waktu habis";
  return "";
}

export function deckAuditNote(verdict: DeckVerdict) {
  if (verdict.verdict === "lulus" && !verdict.aiUnavailable) return "Deck lolos audit AI.";
  const remaining = verdict.issues.filter(blocking).slice(0, 6).map((issue) => `${issue.slide ? `slide ${issue.slide}` : "umum"}: ${issue.problem}`);
  return `Deck diserahkan dengan catatan audit${verdict.aiUnavailable ? ` (auditor AI tidak tersedia${aiFailureReason(verdict)})` : ""}${remaining.length ? `: ${remaining.join("; ")}` : "."}`;
}
