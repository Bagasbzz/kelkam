/**
 * src/lib/server/analytics.ts
 * -----------------------------------------------------------------------------
 * Pencatatan data Tahap 3 (keputusan K7: tabel milik sendiri). Prinsip:
 *  - Tidak pernah memblokir atau menggagalkan fitur: semua tulisan dibungkus try/catch,
 *    dan bila tabel belum dibuat (SQL hotfix belum dijalankan) pencatatan dilewati diam-diam.
 *  - Tidak menyimpan IP atau isi prompt. Pengunjung diwakili ID acak per browser.
 */
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

let warned = false;
function swallow(error: unknown) {
  if (warned) return;
  warned = true;
  console.warn("[analytics] pencatatan dilewati:", error instanceof Error ? error.message.slice(0, 200) : error);
}

/** Normalisasi path: tanpa query, ID panjang diganti ":id" agar bisa dijumlah per halaman. */
export function normalizePath(raw: unknown) {
  const value = typeof raw === "string" ? raw : "";
  const path = value.split(/[?#]/)[0].slice(0, 200);
  if (!path.startsWith("/")) return null;
  return path
    .split("/")
    .map((part) => (/^[0-9a-f-]{20,}$/i.test(part) || /^[a-z0-9_-]{20,}$/i.test(part) || /^\d{4,}$/.test(part) ? ":id" : part))
    .join("/") || "/";
}

/** Fitur dari path, mis. /dashboard → laporan. */
export function featureOf(path: string) {
  const first = path.split("/")[1] || "beranda";
  const map: Record<string, string> = { dashboard: "laporan", presentasi: "presentasi", studio: "studio", tugas: "tugas", "uml-builder": "diagram", "data-synthesizer": "olah-data", "template-generator": "editor", "ai-tools": "ai-tools", "fix-format": "rapikan-format", tools: "alat-pdf", tracker: "pantau", fitur: "halaman-fitur", login: "login" };
  return map[first] ?? (first === "beranda" ? "beranda" : first.slice(0, 40));
}

export async function recordPageView(input: { visitorId: string; userId: string | null; path: string }) {
  try {
    await prisma.activityEvent.create({ data: { visitorId: input.visitorId.slice(0, 64), userId: input.userId, kind: "page", path: input.path, feature: featureOf(input.path) } });
  } catch (error) { swallow(error); }
}

const PRESENCE_INTERVAL_MS = 5 * 60_000;
const presenceSeen = new Map<string, number>();

/** "Terakhir aktif" per akun, ditulis maks. sekali per 5 menit per proses. */
export function touchPresence(userId: string) {
  const now = Date.now();
  if ((presenceSeen.get(userId) ?? 0) > now - PRESENCE_INTERVAL_MS) return;
  presenceSeen.set(userId, now);
  if (presenceSeen.size > 5000) presenceSeen.clear();
  void prisma.userPresence.upsert({ where: { userId }, create: { userId, lastSeenAt: new Date(now) }, update: { lastSeenAt: new Date(now) } }).catch(swallow);
}

export async function recordLogin(userId: string, method: "password" | "register" | "google" | "otp" = "password") {
  try {
    await prisma.loginEvent.create({ data: { userId, method } });
  } catch (error) { swallow(error); }
  touchPresence(userId);
}

export interface AiUsageRecord {
  ownerId: string;
  operation: string;
  model: string;
  kind: "chat" | "image";
  inputTokens: number;
  outputTokens: number;
  /** Token yang dibaca dari cache provider (murah). */
  cacheReadTokens?: number;
  /** Token yang ditulis ke cache provider (di MindAku ±16x harga input). */
  cacheWriteTokens?: number;
  /** ID agent run dan nomor langkahnya, bila panggilan berasal dari agent. */
  runId?: string | null;
  step?: number | null;
  /** Objek `usage` mentah dari provider (hanya angka), untuk memastikan nama kolom cache provider. */
  usageRaw?: unknown;
  actual: boolean;
  ok: boolean;
}

/**
 * Kolom cache/run baru butuh SQL `database-hotfix-2026-11-28-ai-usage-cache.sql`. Sebelum dijalankan,
 * baris tetap dicatat dengan kolom lama saja (input/output), seperti perilaku sebelumnya.
 */
let extendedColumnsMissing = false;

export function recordAiUsage(input: AiUsageRecord) {
  const clamp = (value: number) => Math.max(0, Math.min(2_000_000_000, Math.round(Number(value) || 0)));
  const basic = {
    ownerId: input.ownerId.slice(0, 100), operation: input.operation.slice(0, 80), model: input.model.slice(0, 80), kind: input.kind,
    inputTokens: clamp(input.inputTokens), outputTokens: clamp(input.outputTokens), actual: input.actual, ok: input.ok,
  };
  const writeBasic = () => prisma.$executeRaw`
    INSERT INTO ai_usage (id, owner_id, operation, model, kind, input_tokens, output_tokens, actual, ok)
    VALUES (${randomUUID()}, ${basic.ownerId}, ${basic.operation}, ${basic.model}, ${basic.kind}, ${basic.inputTokens}, ${basic.outputTokens}, ${basic.actual}, ${basic.ok})`;
  if (extendedColumnsMissing) { void writeBasic().catch(swallow); return; }
  const raw = rawUsageJson(input.usageRaw);
  void prisma.aiUsage.create({
    data: {
      ...basic,
      cacheReadTokens: clamp(input.cacheReadTokens ?? 0),
      cacheWriteTokens: clamp(input.cacheWriteTokens ?? 0),
      runId: input.runId ? input.runId.slice(0, 64) : null,
      step: input.step == null ? null : clamp(input.step),
      ...(raw === undefined ? {} : { usageRaw: raw }),
    },
    select: { id: true },
  }).catch((error: unknown) => {
    // Kolom baru belum ada (P2022) → pakai kolom lama untuk sisa umur proses.
    if ((error as { code?: string })?.code !== "P2022" && !/column|kolom/i.test(error instanceof Error ? error.message : "")) return swallow(error);
    extendedColumnsMissing = true;
    return writeBasic().catch(swallow);
  });
}

/** Simpan `usage` mentah hanya bila kecil dan berisi angka/objek angka (tanpa teks prompt). */
function rawUsageJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const onlyNumbers = (v: unknown, depth: number): boolean => typeof v === "number" || v === null
    || (depth < 3 && typeof v === "object" && !Array.isArray(v) && Object.values(v as Record<string, unknown>).every((x) => onlyNumbers(x, depth + 1)));
  const json = JSON.stringify(value);
  if (json.length > 2000 || !onlyNumbers(value, 0)) return undefined;
  return JSON.parse(json) as Prisma.InputJsonValue;
}

type UsageObject = Record<string, unknown> & { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: Record<string, unknown> };
export interface ParsedUsage { input: number; output: number; actual: boolean; cacheRead: number; cacheWrite: number; raw?: unknown }

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

/**
 * Nama kolom cache MindAku BELUM diketahui, jadi beberapa format umum dibaca:
 * Anthropic (`cache_read_input_tokens`, `cache_creation_input_tokens`), OpenAI
 * (`prompt_tokens_details.cached_tokens`), DeepSeek (`prompt_cache_hit_tokens`), dan varian
 * `prompt_tokens_details.cache_write_tokens`/`cache_creation_tokens`. Objek mentah ikut disimpan
 * di `usage_raw` agar nama yang benar bisa dipastikan dari data.
 */
export function cacheFromUsage(usage: UsageObject): { cacheRead: number; cacheWrite: number } {
  const details = usage.prompt_tokens_details && typeof usage.prompt_tokens_details === "object" ? usage.prompt_tokens_details : {};
  const cacheRead = num(usage.cache_read_input_tokens) ?? num(details.cached_tokens) ?? num(details.cache_read_tokens) ?? num(usage.prompt_cache_hit_tokens) ?? 0;
  const cacheWrite = num(usage.cache_creation_input_tokens) ?? num(details.cache_creation_tokens) ?? num(details.cache_write_tokens) ?? num(usage.cache_write_tokens) ?? 0;
  return { cacheRead, cacheWrite };
}

function fromUsage(usage: UsageObject): ParsedUsage {
  return { input: usage.prompt_tokens ?? 0, output: usage.completion_tokens ?? 0, actual: true, ...cacheFromUsage(usage), raw: usage };
}

/**
 * Baca angka token dari respons provider tanpa mengganggu pemanggil:
 * JSON biasa → usage; SSE streaming → chunk terakhir yang memuat usage, atau perkiraan dari panjang teks.
 */
export async function usageFromResponse(response: Response, estimatedInput: number): Promise<ParsedUsage> {
  const text = await response.text();
  const type = response.headers.get("content-type") || "";
  if (!type.includes("event-stream")) {
    const usage = (JSON.parse(text) as { usage?: UsageObject }).usage;
    if (usage) return fromUsage(usage);
    return { input: estimatedInput, output: Math.ceil(text.length / 4), actual: false, cacheRead: 0, cacheWrite: 0 };
  }
  let contentChars = 0;
  let usage: UsageObject | undefined;
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
    try {
      const chunk = JSON.parse(line.slice(5)) as { usage?: typeof usage; choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }> };
      if (chunk.usage) usage = chunk.usage;
      const delta = chunk.choices?.[0]?.delta;
      contentChars += (delta?.content?.length ?? 0) + (delta?.reasoning_content?.length ?? 0);
    } catch { /* potongan SSE tidak lengkap */ }
  }
  if (usage) return fromUsage(usage);
  return { input: estimatedInput, output: Math.ceil(contentChars / 3), actual: false, cacheRead: 0, cacheWrite: 0 };
}

/** Log audit aksi admin (reset sandi, ubah role, dll.). Gagal mencatat tidak membatalkan aksi. */
export async function recordAdminAction(input: { actorId: string; action: string; targetId?: string | null; detail?: string }) {
  try {
    await prisma.adminAuditLog.create({ data: { actorId: input.actorId, action: input.action.slice(0, 60), targetId: input.targetId ?? null, detail: (input.detail || "").slice(0, 500) } });
  } catch (error) { swallow(error); }
}
