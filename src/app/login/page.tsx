"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, LogIn, LogOut, ShieldCheck, UserPlus } from "lucide-react";
import Button from "@/components/ui/Button";
import { useAuth } from "@/components/AuthProvider";

/**
 * /login, Full-page login (and register) form.
 *
 * Dipakai ketika middleware (src/proxy.ts) redirect user yang belum login
 * dari path terproteksi. Selalu include `?redirect=<path>` di query.
 *
 * Pakai AuthProvider context supaya state sinkron dengan Navbar / modal lain.
 *
 * useSearchParams() WAJIB dibungkus <Suspense> di Next.js 15+, tanpa itu
 * `next build` fail dengan "should be wrapped in a suspense boundary".
 */
export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[calc(100dvh-72px)] items-center justify-center bg-slate-50">
          <p className="text-sm text-slate-500">Memuat…</p>
        </div>
      }
    >
      <LoginPageInner />
    </Suspense>
  );
}

const GOOGLE_ERROR_MESSAGE: Record<string, string> = {
  denied: "Login Google dibatalkan.",
  invalid_state: "Sesi login Google kedaluwarsa. Coba lagi.",
  token_exchange_failed: "Gagal terhubung ke Google. Coba lagi.",
  invalid_token: "Google menolak verifikasi. Coba lagi.",
  email_not_verified: "Email Google kamu belum terverifikasi oleh Google.",
  not_configured: "Login Google belum diaktifkan di server ini.",
  server_error: "Terjadi kesalahan. Coba lagi sebentar.",
};

const RESEND_COOLDOWN_SECONDS = 60;

function LoginPageInner() {
  const searchParams = useSearchParams();
  const redirectTarget = searchParams.get("redirect") || "/";
  const initialMode = searchParams.get("mode") === "register" ? "register" : "login";
  const googleError = searchParams.get("google_error");

  const { user, loading, login, register, verifyOtp, resendOtp, forgotPassword, resetPassword, logout } = useAuth();

  const [mode, setMode] = useState<"login" | "register" | "otp" | "forgot" | "reset">(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [otp, setOtp] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(googleError ? GOOGLE_ERROR_MESSAGE[googleError] || "Login Google gagal." : null);
  const [resendCooldown, setResendCooldown] = useState(0);

  const cooldownTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (cooldownTimer.current) clearInterval(cooldownTimer.current);
    };
  }, []);

  function startResendCooldown() {
    setResendCooldown(RESEND_COOLDOWN_SECONDS);
    if (cooldownTimer.current) clearInterval(cooldownTimer.current);
    cooldownTimer.current = setInterval(() => {
      setResendCooldown((value) => {
        if (value <= 1) {
          if (cooldownTimer.current) clearInterval(cooldownTimer.current);
          return 0;
        }
        return value - 1;
      });
    }, 1000);
  }

  // Full-page navigation, bukan router.replace: halaman tujuan dijaga proxy
  // yang membaca cookie sesi, dan hosting me-rewrite path ke subfolder app.
  // Navigasi client-side ke sana bisa berhenti diam tanpa pindah halaman.
  function goToTarget() {
    // Hanya path internal yang diizinkan, cegah open redirect ke domain lain.
    const safeTarget =
      redirectTarget.startsWith("/") && !redirectTarget.startsWith("//") ? redirectTarget : "/";
    window.location.assign(safeTarget);
  }

  // Kalau user udah login, redirect sekalian ke target.
  useEffect(() => {
    if (!loading && user) {
      goToTarget();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, user, redirectTarget]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Isi email dan password dulu.");
      return;
    }
    if (mode === "register" && password.length < 8) {
      setError("Password minimal 8 karakter.");
      return;
    }
    setBusy(true);
    try {
      const result = mode === "login"
        ? await login(email.trim(), password)
        : await register(email.trim(), password, name.trim() || undefined);
      if (!result.ok) {
        if (result.needsVerification) {
          setEmail(result.email || email.trim());
          setMode("otp");
          startResendCooldown();
          return;
        }
        setError(result.error || "Gagal.");
        return;
      }
      if (result.needsVerification) {
        setEmail(result.email || email.trim());
        setMode("otp");
        startResendCooldown();
        return;
      }
      goToTarget();
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (otp.trim().length !== 6) {
      setError("Kode verifikasi 6 digit.");
      return;
    }
    setBusy(true);
    try {
      const result = await verifyOtp(email, otp.trim());
      if (!result.ok) {
        setError(result.error || "Verifikasi gagal.");
        return;
      }
      goToTarget();
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    setError(null);
    setBusy(true);
    try {
      const result = await resendOtp(email);
      if (!result.ok) {
        setError(result.error || "Gagal mengirim ulang kode.");
        return;
      }
      startResendCooldown();
    } finally {
      setBusy(false);
    }
  }

  async function submitForgot(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await forgotPassword(email.trim());
      if (!result.ok) {
        setError(result.error || "Gagal mengirim kode.");
        return;
      }
      setEmail(result.email || email.trim());
      setOtp("");
      setPassword("");
      setMode("reset");
      startResendCooldown();
    } finally {
      setBusy(false);
    }
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (otp.trim().length !== 6) {
      setError("Kode 6 digit.");
      return;
    }
    if (password.length < 8) {
      setError("Password minimal 8 karakter.");
      return;
    }
    setBusy(true);
    try {
      const result = await resetPassword(email, otp.trim(), password);
      if (!result.ok) {
        setError(result.error || "Gagal mengatur password.");
        return;
      }
      goToTarget();
    } finally {
      setBusy(false);
    }
  }

  async function handleResendReset() {
    setError(null);
    setBusy(true);
    try {
      const result = await forgotPassword(email);
      if (!result.ok) {
        setError(result.error || "Gagal mengirim ulang kode.");
        return;
      }
      startResendCooldown();
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    setBusy(true);
    await logout();
    setBusy(false);
  }

  function googleHref() {
    const safeTarget =
      redirectTarget.startsWith("/") && !redirectTarget.startsWith("//") ? redirectTarget : "/";
    return `/api/auth/google/start?redirect=${encodeURIComponent(safeTarget)}`;
  }

  if (loading) {
    return (
      <div className="flex min-h-[calc(100dvh-72px)] items-center justify-center bg-slate-50">
        <p className="text-sm text-slate-500">Memuat sesi…</p>
      </div>
    );
  }

  if (user) {
    return (
      <div className="flex min-h-[calc(100dvh-72px)] items-center justify-center bg-slate-50 px-4 py-8 sm:py-16">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
          <h1 className="text-2xl font-bold text-slate-900">Kamu sudah masuk</h1>
          <p className="mt-2 text-sm text-slate-600">
            Masuk sebagai <strong>{user.email || user.id}</strong>.
          </p>
          <div className="mt-6 flex flex-col gap-3">
            <Button
              variant="primary"
              size="md"
              icon={ArrowRight}
              onClick={goToTarget}
            >
              Lanjutkan
            </Button>
            <Button
              variant="outline"
              size="md"
              icon={LogOut}
              onClick={() => void handleLogout()}
              disabled={busy}
            >
              Keluar
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (mode === "forgot" || mode === "reset") {
    const reset = mode === "reset";
    return (
      <div className="flex min-h-[calc(100dvh-72px)] items-center justify-center bg-slate-50 px-4 py-8 sm:py-16">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode(reset ? "forgot" : "login");
            }}
            className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-slate-500 hover:text-blue-600"
          >
            <ArrowLeft className="h-4 w-4" />
            {reset ? "Ganti email" : "Kembali"}
          </button>

          <div className="mt-4 flex items-center gap-2 text-sm font-medium text-blue-600">
            <ShieldCheck className="h-4 w-4" />
            Lupa password
          </div>
          <h1 className="mt-2 text-2xl font-black text-slate-900 md:text-3xl">Atur ulang password</h1>
          <p className="mt-2 text-sm text-slate-600">
            {reset
              ? <>Kode sudah dikirim ke <strong>{email}</strong> (kalau terdaftar). Berlaku 10 menit, cek juga folder Spam.</>
              : "Masukkan email akun kamu. Kami kirim kode untuk mengatur password baru."}
          </p>

          <form onSubmit={reset ? submitReset : submitForgot} className="mt-6 space-y-4">
            {!reset ? (
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="forgot-email">Email</label>
                <input
                  id="forgot-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="nama@email.com"
                  autoComplete="email"
                  required
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-base outline-none transition focus:border-blue-500 sm:text-sm"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="reset-code">Kode dari email</label>
                  <input
                    id="reset-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={otp}
                    onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                    maxLength={6}
                    required
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-center text-lg tracking-[0.5em] outline-none transition focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="reset-password">Password baru</label>
                  <div className="relative">
                    <input
                      id="reset-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Minimal 8 karakter"
                      autoComplete="new-password"
                      minLength={8}
                      required
                      className="w-full rounded-xl border border-slate-200 py-3 pl-4 pr-12 text-base outline-none transition focus:border-blue-500 sm:text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
                      className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                    </button>
                  </div>
                </div>
              </>
            )}

            {error && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}

            <Button type="submit" variant="primary" size="md" icon={ArrowRight} isLoading={busy} disabled={busy} className="w-full">
              {busy ? "Memproses…" : reset ? "Simpan password dan masuk" : "Kirim kode"}
            </Button>
          </form>

          {reset && (
            <div className="mt-6 border-t border-slate-100 pt-3 text-center text-sm">
              <button
                type="button"
                onClick={() => void handleResendReset()}
                disabled={busy || resendCooldown > 0}
                className="min-h-11 w-full rounded-xl px-3 py-2.5 font-bold text-blue-600 hover:bg-slate-50 hover:underline disabled:cursor-not-allowed disabled:text-slate-400 disabled:no-underline"
              >
                {resendCooldown > 0 ? `Kirim ulang kode (${resendCooldown}s)` : "Kirim ulang kode"}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === "otp") {
    return (
      <div className="flex min-h-[calc(100dvh-72px)] items-center justify-center bg-slate-50 px-4 py-8 sm:py-16">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode("login");
            }}
            className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-slate-500 hover:text-blue-600"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali
          </button>

          <div className="mt-4 flex items-center gap-2 text-sm font-medium text-blue-600">
            <ShieldCheck className="h-4 w-4" />
            Verifikasi email
          </div>
          <h1 className="mt-2 text-2xl font-black text-slate-900 md:text-3xl">Masukkan kode</h1>
          <p className="mt-2 text-sm text-slate-600">
            Kode verifikasi sudah dikirim ke <strong>{email}</strong>. Berlaku 10 menit.
          </p>

          <form onSubmit={submitOtp} className="mt-6 space-y-4">
            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="login-otp">
                Kode verifikasi
              </label>
              <input
                id="login-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={otp}
                onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                maxLength={6}
                required
                className="w-full rounded-xl border border-slate-200 px-4 py-3 text-center text-lg tracking-[0.5em] outline-none transition focus:border-blue-500"
              />
            </div>

            {error && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}

            <Button
              type="submit"
              variant="primary"
              size="md"
              icon={ArrowRight}
              isLoading={busy}
              disabled={busy}
              className="w-full"
            >
              {busy ? "Memproses…" : "Verifikasi"}
            </Button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-3 text-center text-sm">
            <button
              type="button"
              onClick={() => void handleResend()}
              disabled={busy || resendCooldown > 0}
              className="min-h-11 w-full rounded-xl px-3 py-2.5 font-bold text-blue-600 hover:bg-slate-50 hover:underline disabled:cursor-not-allowed disabled:text-slate-400 disabled:no-underline"
            >
              {resendCooldown > 0 ? `Kirim ulang kode (${resendCooldown}s)` : "Kirim ulang kode"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-72px)] items-center justify-center bg-slate-50 px-4 py-8 sm:py-16">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl sm:p-8">
        <Link
          href="/"
          className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-slate-500 hover:text-blue-600"
        >
          <ArrowLeft className="h-4 w-4" />
          Beranda
        </Link>

        <div className="mt-4 flex items-center gap-2 text-sm font-medium text-blue-600">
          {mode === "login" ? (
            <LogIn className="h-4 w-4" />
          ) : (
            <UserPlus className="h-4 w-4" />
          )}
          {mode === "login" ? "Masuk" : "Daftar"}
        </div>
        <h1 className="mt-2 text-2xl font-black text-slate-900 md:text-3xl">
          {mode === "login" ? "Masuk" : "Buat akun"}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {mode === "login"
            ? "Masuk untuk melihat tugas dan laporan kamu."
            : "Buat akun untuk mulai mengumpulkan tugas dan menyimpan laporan."}
        </p>

        <a
          href={googleHref()}
          className="mt-6 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
            <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.47c-.28 1.5-1.13 2.77-2.4 3.62v3.01h3.88c2.27-2.09 3.58-5.17 3.58-8.66z" />
            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.01c-1.08.72-2.45 1.15-4.05 1.15-3.11 0-5.75-2.1-6.69-4.92H1.3v3.09C3.26 21.3 7.3 24 12 24z" />
            <path fill="#FBBC05" d="M5.31 14.31A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.57.4-2.31V6.6H1.3A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.3 5.4l4.01-3.09z" />
            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.44-3.44C17.94 1.19 15.23 0 12 0 7.3 0 3.26 2.7 1.3 6.6l4.01 3.09c.94-2.82 3.58-4.94 6.69-4.94z" />
          </svg>
          Masuk dengan Google
        </a>

        <div className="my-5 flex items-center gap-3 text-xs font-medium text-slate-400">
          <div className="h-px flex-1 bg-slate-200" />
          atau
          <div className="h-px flex-1 bg-slate-200" />
        </div>

        <form onSubmit={submit} className="space-y-4">
          {mode === "register" && (
            <div>
              <label
                className="mb-1 block text-sm font-medium text-slate-700"
                htmlFor="login-name"
              >
                Nama (opsional)
              </label>
              <input
                id="login-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Nama panggilan"
                maxLength={80}
                autoComplete="name"
                className="w-full rounded-xl border border-slate-200 px-4 py-3 text-base outline-none transition focus:border-blue-500 sm:text-sm"
              />
            </div>
          )}
          <div>
            <label
              className="mb-1 block text-sm font-medium text-slate-700"
              htmlFor="login-email"
            >
              Email
            </label>
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="nama@email.com"
              autoComplete={mode === "login" ? "username" : "email"}
              required
              className="w-full rounded-xl border border-slate-200 px-4 py-3 text-base outline-none transition focus:border-blue-500 sm:text-sm"
            />
          </div>
          <div>
            <label
              className="mb-1 block text-sm font-medium text-slate-700"
              htmlFor="login-password"
            >
              Password
            </label>
            <div className="relative">
            <input
              id="login-password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={mode === "register" ? "Minimal 8 karakter" : "Password"}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              required
              className="w-full rounded-xl border border-slate-200 py-3 pl-4 pr-12 text-base outline-none transition focus:border-blue-500 sm:text-sm"
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
              className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-slate-400 hover:text-slate-700"
            >
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
            </div>
          </div>

          {mode === "login" && (
            <div className="-mt-2 text-right">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setPassword("");
                  setMode("forgot");
                }}
                className="text-sm font-bold text-blue-600 hover:underline"
              >
                Lupa password?
              </button>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              {error}
            </p>
          )}

          <Button
            type="submit"
            variant="primary"
            size="md"
            icon={ArrowRight}
            isLoading={busy}
            disabled={busy}
            className="w-full"
          >
            {busy ? "Memproses…" : mode === "login" ? "Masuk" : "Daftar"}
          </Button>
        </form>

        <div className="mt-6 border-t border-slate-100 pt-3 text-center text-sm">
          {mode === "login" ? (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setMode("register");
              }}
              className="min-h-11 w-full rounded-xl px-3 py-2.5 font-bold text-blue-600 hover:bg-slate-50 hover:underline"
            >
              Belum punya akun? Daftar di sini
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setMode("login");
              }}
              className="min-h-11 w-full rounded-xl px-3 py-2.5 font-bold text-blue-600 hover:bg-slate-50 hover:underline"
            >
              Sudah punya akun? Masuk
            </button>
          )}
        </div>

        <p className="mt-4 text-center text-xs text-slate-400">
          Kami memakai cookie agar kamu tetap masuk.
        </p>
      </div>
    </div>
  );
}
