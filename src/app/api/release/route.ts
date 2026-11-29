import { loadMaintenance } from "@/lib/server/maintenance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Dipakai verifikasi deploy (GitHub Actions). Tetap terbuka saat maintenance; hanya memuat nomor commit
 * dan apakah maintenance aktif (informasi yang sudah terlihat publik lewat respons 503), tanpa pesan atau data lain.
 */
export async function GET() {
  const commit = process.env.APPLICATION_RELEASE || "unknown";
  const maintenance = (await loadMaintenance()).enabled;
  return Response.json({ commit, maintenance }, {
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}
