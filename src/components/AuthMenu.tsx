/**
 * src/components/AuthMenu.tsx
 * -----------------------------------------------------------------------------
 * Menu autentikasi di navbar.
 *
 * Fungsi:
 *   - Tampilkan status user (email kalau login, "Masuk" kalau belum).
 *   - Modal login & register dengan toggle mode.
 *   - Tombol logout untuk user yang sudah login.
 *
 * State lokal (tidak di-context supaya modal UI tidak re-render seluruh app):
 *   - open: boolean, modal terbuka?
 *   - mode: "login" | "register" | "otp" (otp: masukkan kode verifikasi email)
 *   - email, password, name: form values
 *   - status: pesan error/info
 *   - busy: loading state saat submit
 *
 * Mode 'register' menambah field "Nama (opsional)".
 *
 * Login/daftar yang membalas needsVerification pindah ke mode "otp" (sama dengan
 * halaman /login). Tombol "Masuk dengan Google" mengarah ke /api/auth/google/start
 * dan kembali ke halaman yang sedang dibuka.
 * -----------------------------------------------------------------------------
 */

"use client";

import { getErrorMessage } from "@/lib/errors";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Eye, EyeOff, LogIn, LogOut, UserRound, X } from "lucide-react";
import { subscribeLoginModal, useAuth } from "@/components/AuthProvider";

export default function AuthMenu() {
  const { user, loading, login, register, verifyOtp, resendOtp, forgotPassword, resetPassword, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"login" | "register" | "otp" | "forgot" | "reset">("login");
  const [otp, setOtp] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);
  const cooldownTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Subscribe ke global trigger supaya komponen manapun (mis. SubmissionForm)
  // bisa minta buka modal login tanpa harus lewat props drilling.
  useEffect(() => {
    return subscribeLoginModal(() => setOpen(true));
  }, []);

  // Tutup dengan Escape key
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  useEffect(() => () => {
    if (cooldownTimer.current) clearInterval(cooldownTimer.current);
  }, []);

  function startResendCooldown() {
    setResendCooldown(60);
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

  function finish() {
    setOpen(false);
    setStatus(null);
    setEmail("");
    setPassword("");
    setName("");
    setOtp("");
    setMode("login");
  }

  function goToOtp(target?: string) {
    setEmail(target || email.trim());
    setOtp("");
    setMode("otp");
    setStatus(null);
    startResendCooldown();
  }

  /** Submit login/daftar. Balasan needsVerification → minta kode OTP dulu (sesi belum dibuat). */
  async function submit() {
    setStatus(null);
    setBusy(true);
    try {
      const result = mode === "login"
        ? await login(email.trim(), password)
        : await register(email.trim(), password, name.trim() || undefined);
      if (result.needsVerification) {
        goToOtp(result.email);
        return;
      }
      if (!result.ok) {
        setStatus(result.error || "Gagal.");
        return;
      }
      finish();
    } catch (error) {
      setStatus(getErrorMessage(error, "Gagal."));
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp() {
    setStatus(null);
    if (otp.trim().length !== 6) {
      setStatus("Kode verifikasi 6 digit.");
      return;
    }
    setBusy(true);
    try {
      const result = await verifyOtp(email, otp.trim());
      if (!result.ok) {
        setStatus(result.error || "Verifikasi gagal.");
        return;
      }
      finish();
    } finally {
      setBusy(false);
    }
  }

  async function handleResend() {
    setStatus(null);
    setBusy(true);
    try {
      const result = await resendOtp(email);
      if (!result.ok) {
        setStatus(result.error || "Gagal mengirim ulang kode.");
        return;
      }
      startResendCooldown();
      setStatus("Kode baru sudah dikirim.");
    } finally {
      setBusy(false);
    }
  }

  /** Lupa password langkah 1: minta kode ke email. */
  async function submitForgot() {
    setStatus(null);
    setBusy(true);
    try {
      const result = await forgotPassword(email.trim());
      if (!result.ok) {
        setStatus(result.error || "Gagal mengirim kode.");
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

  /** Lupa password langkah 2: kode + password baru, lalu langsung masuk. */
  async function submitReset() {
    setStatus(null);
    if (otp.trim().length !== 6) {
      setStatus("Kode 6 digit.");
      return;
    }
    if (password.length < 8) {
      setStatus("Password minimal 8 karakter.");
      return;
    }
    setBusy(true);
    try {
      const result = await resetPassword(email, otp.trim(), password);
      if (!result.ok) {
        setStatus(result.error || "Gagal mengatur password.");
        return;
      }
      finish();
    } finally {
      setBusy(false);
    }
  }

  async function handleResendReset() {
    setStatus(null);
    setBusy(true);
    try {
      const result = await forgotPassword(email);
      if (!result.ok) {
        setStatus(result.error || "Gagal mengirim ulang kode.");
        return;
      }
      startResendCooldown();
      setStatus("Kode baru sudah dikirim.");
    } finally {
      setBusy(false);
    }
  }

  function googleHref() {
    const path = typeof window === "undefined" ? "/" : window.location.pathname + window.location.search;
    const safe = path.startsWith("/") && !path.startsWith("//") ? path : "/";
    return `/api/auth/google/start?redirect=${encodeURIComponent(safe)}`;
  }

  return (
    <>
      {/* Trigger button (selalu tampil di navbar) */}
      <button
        type="button"
        onClick={() => {
          setStatus(null);
          setOpen(true);
          setMode("login");
        }}
        aria-label={loading ? "Memuat akun" : user ? `Akun: ${user.email}` : "Masuk atau daftar"}
        className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 sm:gap-2 rounded-xl border border-slate-200 bg-white/90 px-2.5 sm:px-3 text-sm font-black text-slate-700 shadow-sm transition-colors hover:border-blue-300 hover:text-blue-700"
      >
        {user ? <UserRound className="h-5 w-5 xl:h-4 xl:w-4" /> : <LogIn className="h-4 w-4" />}
        {/* Belum login: "Masuk" selalu terlihat (juga di HP). Sudah login: email di layar lebar (1280px+), selain itu ikon saja. */}
        {/* Saat memuat cukup ikon (agar lebar tombol tidak melompat dan nama situs tidak terpotong di HP). */}
        {!loading && <span className={`${user ? "hidden xl:inline" : "inline"} max-w-40 truncate`}>{user?.email || "Masuk"}</span>}
      </button>

      {/* Modal login / register */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          className="fixed inset-0 z-[250] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm overflow-y-auto"
        >
          <div className="w-full max-w-md my-auto max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl">
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <h2 id="auth-modal-title" className="text-xl font-black text-slate-900">
                  {mode === "login" ? "Masuk" : mode === "register" ? "Buat akun" : mode === "otp" ? "Verifikasi email" : "Atur ulang password"}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {mode === "otp" || mode === "reset"
                    ? <>Kode 6 digit sudah dikirim ke <strong>{email}</strong>. Berlaku 10 menit. Cek juga folder Spam.</>
                    : mode === "forgot"
                    ? "Masukkan email akun kamu. Kami kirim kode untuk mengatur password baru."
                    : "Dengan akun, tugas dan laporan kamu tersimpan dan hanya bisa dilihat oleh kamu."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="shrink-0 rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Tutup"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {user ? (
              // User sudah login → tampilkan info + tombol keluar
              <div>
                <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-700">
                  Masuk sebagai <strong>{user.email || user.id}</strong>
                </div>
                <a href="/profil" className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-black text-slate-700 hover:bg-slate-50">
                  <UserRound className="h-4 w-4" /> Profil
                </a>
                {user.superAdmin && (
                  <a href="/superadmin" className="mt-3 inline-flex w-full items-center justify-center rounded-xl bg-slate-900 px-4 py-3 text-sm font-black text-white hover:bg-slate-800">
                    Panel super admin
                  </a>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    setBusy(true);
                    await logout();
                    setBusy(false);
                    setOpen(false);
                  }}
                  disabled={busy}
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-3 text-sm font-black text-white disabled:opacity-50"
                >
                  <LogOut className="h-4 w-4" /> Keluar
                </button>
              </div>
            ) : mode === "otp" ? (
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitOtp();
                }}
              >
                <label className="block text-xs font-black uppercase tracking-wider text-slate-500" htmlFor="auth-otp">
                  Kode verifikasi
                </label>
                <input
                  id="auth-otp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  value={otp}
                  onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="123456"
                  maxLength={6}
                  required
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-center text-lg tracking-[0.5em] outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-blue-600 px-4 py-3.5 text-base sm:text-sm font-black text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? "Memproses…" : "Verifikasi"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleResend()}
                  disabled={busy || resendCooldown > 0}
                  className="w-full rounded-xl py-2.5 text-sm font-bold text-blue-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400"
                >
                  {resendCooldown > 0 ? `Kirim ulang kode (${resendCooldown}s)` : "Kirim ulang kode"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatus(null);
                    setMode("login");
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-bold text-slate-500 hover:bg-slate-50 hover:text-blue-600"
                >
                  <ArrowLeft className="h-4 w-4" /> Kembali
                </button>
              </form>
            ) : mode === "forgot" ? (
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitForgot();
                }}
              >
                <label className="block text-xs font-black uppercase tracking-wider text-slate-500" htmlFor="auth-forgot-email">
                  Email
                </label>
                <input
                  id="auth-forgot-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="nama@email.com"
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-base sm:text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-blue-600 px-4 py-3.5 text-base sm:text-sm font-black text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? "Memproses…" : "Kirim kode"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatus(null);
                    setMode("login");
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-bold text-slate-500 hover:bg-slate-50 hover:text-blue-600"
                >
                  <ArrowLeft className="h-4 w-4" /> Kembali ke Masuk
                </button>
              </form>
            ) : mode === "reset" ? (
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitReset();
                }}
              >
                <div>
                  <label className="block text-xs font-black uppercase tracking-wider text-slate-500" htmlFor="auth-reset-code">
                    Kode dari email
                  </label>
                  <input
                    id="auth-reset-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    value={otp}
                    onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                    maxLength={6}
                    required
                    className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 text-center text-lg tracking-[0.5em] outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase tracking-wider text-slate-500" htmlFor="auth-new-password">
                    Password baru
                  </label>
                  <div className="relative mt-1">
                    <input
                      id="auth-new-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Minimal 8 karakter"
                      className="w-full rounded-xl border border-slate-200 py-3 pl-4 pr-12 text-base sm:text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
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
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-blue-600 px-4 py-3.5 text-base sm:text-sm font-black text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? "Memproses…" : "Simpan password dan masuk"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleResendReset()}
                  disabled={busy || resendCooldown > 0}
                  className="w-full rounded-xl py-2.5 text-sm font-bold text-blue-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-400"
                >
                  {resendCooldown > 0 ? `Kirim ulang kode (${resendCooldown}s)` : "Kirim ulang kode"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatus(null);
                    setMode("forgot");
                  }}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-bold text-slate-500 hover:bg-slate-50 hover:text-blue-600"
                >
                  <ArrowLeft className="h-4 w-4" /> Ganti email
                </button>
              </form>
            ) : (
              // Form login / register. Teks input 16px di HP agar iPhone tidak memperbesar layar saat mengetik.
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <a
                  href={googleHref()}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                >
                  <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
                    <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.47c-.28 1.5-1.13 2.77-2.4 3.62v3.01h3.88c2.27-2.09 3.58-5.17 3.58-8.66z" />
                    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.01c-1.08.72-2.45 1.15-4.05 1.15-3.11 0-5.75-2.1-6.69-4.92H1.3v3.09C3.26 21.3 7.3 24 12 24z" />
                    <path fill="#FBBC05" d="M5.31 14.31A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.57.4-2.31V6.6H1.3A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.3 5.4l4.01-3.09z" />
                    <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.44-3.44C17.94 1.19 15.23 0 12 0 7.3 0 3.26 2.7 1.3 6.6l4.01 3.09c.94-2.82 3.58-4.94 6.69-4.94z" />
                  </svg>
                  Masuk dengan Google
                </a>
                <div className="flex items-center gap-3 text-xs font-medium text-slate-400">
                  <div className="h-px flex-1 bg-slate-200" />
                  atau
                  <div className="h-px flex-1 bg-slate-200" />
                </div>
                {mode === "register" && (
                  <div>
                    <label className="block text-xs font-black uppercase tracking-wider text-slate-500" htmlFor="auth-name">
                      Nama (opsional)
                    </label>
                    <input
                      id="auth-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Nama panggilan"
                      autoComplete="name"
                      className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 text-base sm:text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-black uppercase tracking-wider text-slate-500" htmlFor="auth-email">
                    Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    inputMode="email"
                    autoComplete={mode === "login" ? "username" : "email"}
                    autoCapitalize="none"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="nama@email.com"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-4 py-3 text-base sm:text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-black uppercase tracking-wider text-slate-500" htmlFor="auth-password">
                    Password
                  </label>
                  <div className="relative mt-1">
                    <input
                      id="auth-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      required
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={mode === "register" ? "Minimal 8 karakter" : "Password"}
                      className="w-full rounded-xl border border-slate-200 py-3 pl-4 pr-12 text-base sm:text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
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
                  <div className="-mt-1 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setStatus(null);
                        setPassword("");
                        setMode("forgot");
                      }}
                      className="text-sm font-bold text-blue-600 hover:underline"
                    >
                      Lupa password?
                    </button>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-blue-600 px-4 py-3.5 text-base sm:text-sm font-black text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {busy ? "Memproses…" : mode === "login" ? "Masuk" : "Daftar"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatus(null);
                    setMode(mode === "login" ? "register" : "login");
                  }}
                  className="w-full rounded-xl py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 hover:text-blue-600"
                >
                  {mode === "login" ? <>Belum punya akun? <span className="text-blue-600">Daftar</span></> : <>Sudah punya akun? <span className="text-blue-600">Masuk</span></>}
                </button>
              </form>
            )}

            {status && <p className="mt-4 rounded-xl bg-blue-50 p-3 text-sm font-semibold text-blue-800">{status}</p>}
          </div>
        </div>
      )}
    </>
  );
}