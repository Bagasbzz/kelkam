/**
 * src/proxy.ts
 * -----------------------------------------------------------------------------
 * Edge-runtime middleware (Next.js "proxy", formerly "middleware").
 * Jalan di tiap request yang match `config.matcher` di bawah.
 *
 * Tanggung jawab:
 *   1. Decode JWT cookie `keluhkampus_session` untuk request ke path terproteksi.
 *   2. Kalau tidak ada / invalid → 401 (API) atau redirect ke /login (page).
 *   3. Rate limit user yang sudah login per endpoint.
 *   4. Forward user.id ke downstream via header `x-keluh-user-id`.
 *
 * PATH YANG DI-PROTECT:
 *   - API:
 *       /api/report-jobs/*
 *       /api/context/extract
 *       /api/references/*
 *       /api/research/*
 *       /api/studio/*
 *       /api/files/*
 *       /api/auth/me
 *   - Page (wajib login):
 *       /studio/*
 *       /dashboard/*
 *       /research/*
 *
 * PATH YANG DI-SKIP:
 *   - /api/waitlist (publik, rate-limit sendiri per-IP)
 *   - Lainnya: dibiarkan lewat (artinya bisa diakses tanpa login).
 *
 * CATATAN KOMPABILITITAS:
 *   - Proxy.js jalan di Edge runtime, jadi TIDAK bisa pakai Node.js modules
 *     (fs, crypto native, dll). Pakai `jose` untuk JWT (web-crypto friendly).
 *   - DB lookup TIDAK dilakukan di sini, terlalu mahal untuk setiap request.
 *     Validasi DB (session row exist) dilakukan di `getCurrentUser()` saat
 *     API route handler jalan. Proxy cukup decode JWT signature.
 * -----------------------------------------------------------------------------
 */

import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { SESSION_COOKIE_NAME } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/request-guards";
import { isMaintenanceExemptPath, isSuperAdminId, loadMaintenance, maintenanceText } from "@/lib/server/maintenance";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/**
 * Path API yang WAJIB terautentikasi.
 * Setiap prefix dicocokkan dengan `pathname.startsWith(prefix)`.
 *
 * Endpoint publik di-explicit-skip di bawah (lihat PUBLIC_API_EXACT_PATHS).
 */
const PROTECTED_API_PREFIXES = [
  "/api/admin/",
  "/api/ai/",
  "/api/fix-format",
  "/api/template",
  "/api/report-jobs/",
  "/api/laporan/",
  "/api/presentasi",
  "/api/context/extract",
  "/api/references/",
  "/api/research/",
  "/api/studio/",
  "/api/files/",
  "/api/tugas/",
  "/api/profile",
];

/**
 * Path API yang publik (skip auth check).
 * `/api/tugas/courses/by-token` dipakai mahasiswa untuk lihat detail course
 * pakai token, sengaja publik, tapi di-handler tetap rate-limit per-IP.
 */
const PUBLIC_API_EXACT_PATHS = [
  "/api/tugas/courses/by-token",
  // Cron tick: auth via REPORT_CRON_SECRET di handler (bukan cookie).
  "/api/report-jobs/tick",
  // Catatan kunjungan (tamu ikut tercatat); handler punya rate limit sendiri dan tidak pernah membuka data.
  "/api/track",
];

/** Endpoint publik berbasis token course (handler memverifikasi token + rate limit sendiri). */
function isPublicTokenEndpoint(pathname: string) {
  return /^\/api\/tugas\/tugas\/[^/]+\/attachments\/[^/]+$/.test(pathname)
    || /^\/api\/tugas\/courses\/[^/]+\/materials\/[^/]+\/download$/.test(pathname);
}

/**
 * Endpoint polling/stream yang dipanggil klien berulang (tiap 0.5-2 s) selama job
 * berjalan. Gateway limit 40/10 menit akan memutus polling → job "macet".
 * Handler masing-masing sudah punya rate limit sendiri yang sesuai.
 */
function isPollingEndpoint(pathname: string) {
  return /^\/api\/report-jobs\/status\/[^/]+$/.test(pathname)
    || /^\/api\/laporan\/sessions\/[^/]+\/run$/.test(pathname)
    || /^\/api\/presentasi\/[^/]+(?:\/(?:run|art))?$/.test(pathname)
    || /^\/api\/tugas\/courses\/[^/]+\/assistant\/run$/.test(pathname)
    || /^\/api\/ai\/generate-image\/[^/]+$/.test(pathname);
}

/**
 * Path page (UI) yang WAJIB login.
 * User yang belum login akan di-redirect ke /login?redirect=<path>.
 *
 * Tugas pages tidak di-protect di sini, banyak path yang read-only untuk
 * publik (mis. /tugas/[token] view course). Page handler masing-masing
 * handle auth state sendiri. `/tugas/admin694` juga dicek di page level.
 */
const PROTECTED_PAGE_PREFIXES = [
  "/superadmin",
  "/studio",
  "/dashboard",
  "/presentasi",
  "/research/new",
  "/profil",
];

/**
 * Secret HARUS sama dengan yang di src/lib/server/auth.ts.
 * Duplikasi ini disengaja, proxy.js jalan di Edge runtime yang tidak bisa
 * import dari kode yg pakai Prisma/argon2 (Node-only modules).
 */
let cachedJwtSecret: Uint8Array | null = null;
/** Lazy: dicek saat request pertama, bukan saat build. */
function getJwtSecret(): Uint8Array {
  if (cachedJwtSecret) return cachedJwtSecret;
  if (process.env.NODE_ENV === "production" && !process.env.AUTH_JWT_SECRET) {
    throw new Error("AUTH_JWT_SECRET wajib di-set di production.");
  }
  cachedJwtSecret = new TextEncoder().encode(
    process.env.AUTH_JWT_SECRET || "keluhkampus-dev-secret-change-me-in-production"
  );
  return cachedJwtSecret;
}

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------

async function sessionUserId(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return "";
  try { return String((await jwtVerify(token, getJwtSecret())).payload.sub || ""); } catch { return ""; }
}

/** Respons penutup bila maintenance aktif, atau null bila request boleh lewat. */
async function maintenanceResponse(request: NextRequest, pathname: string) {
  if (isMaintenanceExemptPath(pathname)) return null;
  const state = await loadMaintenance();
  if (!state.enabled) return null;
  const userId = await sessionUserId(request);
  if (userId && await isSuperAdminId(userId)) return null;
  const headers = { "Retry-After": "600", "Cache-Control": "no-store" };
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ success: false, maintenance: true, error: maintenanceText(state) }, { status: 503, headers });
  }
  return NextResponse.rewrite(new URL("/maintenance", request.url), { status: 503, headers });
}

// ---------------------------------------------------------------------------
// Main handler
// ---------------------------------------------------------------------------

export async function proxy(request: NextRequest) {
  const { pathname: rawPathname } = request.nextUrl;
  // Subdomain super admin (admin.keluhkampus.id): beranda subdomain = panel /superadmin.
  // Halaman ini sendiri memeriksa super admin; proxy hanya memastikan sudah login.
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").split(",")[0].trim().toLowerCase();
  const adminHost = host.startsWith("admin.");
  const pathname = adminHost && rawPathname === "/" ? "/superadmin" : rawPathname;

  // Mode maintenance: semua halaman & API ditutup kecuali untuk super admin (cek DB, ter-cache).
  const blocked = await maintenanceResponse(request, pathname);
  if (blocked) return blocked;

  // Skip publik endpoint (waitlist + by-token course lookup rate-limit dirinya sendiri).
  if (pathname === "/api/waitlist") return NextResponse.next();
  if (PUBLIC_API_EXACT_PATHS.includes(pathname)) return NextResponse.next();
  if ((request.method === "GET" || request.method === "HEAD") && isPublicTokenEndpoint(pathname)) return NextResponse.next();

  const isProtectedApi = PROTECTED_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  const isProtectedPage = PROTECTED_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  // Bukan path terproteksi → biarkan lewat.
  if (!isProtectedApi && !isProtectedPage) return NextResponse.next();

  // -------------------------------------------------------------------------
  // Auth check
  // -------------------------------------------------------------------------
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    if (isProtectedApi) {
      return NextResponse.json(
        { success: false, error: "Silakan masuk terlebih dahulu untuk melanjutkan." },
        { status: 401 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", rawPathname);
    return NextResponse.redirect(loginUrl);
  }

  // -------------------------------------------------------------------------
  // JWT verify (signature + expiry)
  // -------------------------------------------------------------------------
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    const userId = String(payload.sub || "");
    if (!userId) throw new Error("missing sub");

    // Rate limit HANYA untuk API (page navigation tidak di-rate-limit di sini;
    // Next.js sudah handle browser-side caching).
    if (isProtectedApi && !isPollingEndpoint(pathname)) {
      // Endpoint "expensive" (AI, fix-format) dapat limit lebih ketat.
      const expensive = pathname.startsWith("/api/ai/") || pathname.startsWith("/api/fix-format");
      const rateLimit = enforceRateLimit(`api-gateway:${userId}:${pathname}`, {
        limit: expensive ? 20 : 40,
        windowMs: 10 * 60 * 1000,
      });
      if (rateLimit) return rateLimit;
    }

    // Forward userId ke downstream handler via header.
    const headers = new Headers(request.headers);
    headers.set("x-keluh-user-id", userId);
    if (pathname !== rawPathname) return NextResponse.rewrite(new URL(pathname, request.url), { request: { headers } });
    return NextResponse.next({ request: { headers } });
  } catch {
    // JWT invalid / expired / corrupt.
    if (isProtectedApi) {
      return NextResponse.json(
        { success: false, error: "Sesi sudah tidak valid. Silakan masuk kembali." },
        { status: 401 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }
}

// ---------------------------------------------------------------------------
// Matcher (paths yang proxy handle)
// ---------------------------------------------------------------------------

export const config = {
  // PENTING: upload raw admin (`/api/files/upload-admin`, `/api/files/upload-video`)
  // sengaja DIKECUALIKAN. Kalau proxy match, Next.js meng-clone body request
  // dengan batas `proxyClientMaxBodySize` dan memotong body di atas batas itu
  // secara diam-diam → file tersimpan rusak. Route tersebut melakukan auth
  // (requireAdmin) + rate limit sendiri.
  // Halaman lain (tanpa ekstensi file) ikut dilewatkan proxy agar mode maintenance bisa menutup seluruh situs;
  // halaman publik langsung diteruskan tanpa cek login.
  matcher: ["/", "/superadmin/:path*", "/api/((?!files/upload-(?:video|admin)).*)", "/studio/:path*", "/dashboard/:path*", "/research/:path*", "/presentasi/:path*", "/((?!api/|_next/|maintenance)[^.]*)"],
};
