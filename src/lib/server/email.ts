/**
 * src/lib/server/email.ts
 * -----------------------------------------------------------------------------
 * Pengiriman email transaksional lewat SMTP akun email cPanel sendiri
 * (mis. noreply@keluhkampus.id). Pola sama dengan mailer webtokoku yang sudah
 * terbukti masuk inbox Gmail dari hosting yang sama.
 *
 * ENVIRONMENT VARIABLES (cPanel → Setup Node.js App):
 *   - SMTP_HOST     : mis. mail.keluhkampus.id
 *   - SMTP_PORT     : 465 (SSL) atau 587 (STARTTLS). Default 465.
 *   - SMTP_USER     : mis. noreply@keluhkampus.id
 *   - SMTP_PASSWORD : password akun email tersebut
 *   - EMAIL_FROM    : opsional, default "KeluhKampus <SMTP_USER>". Boleh nama saja.
 *
 * Kalau SMTP belum di-set:
 *   - production → melempar error (jangan diam-diam "berhasil" tanpa email terkirim).
 *   - dev/test   → kode OTP dicetak ke console supaya alur tetap bisa diuji.
 * -----------------------------------------------------------------------------
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import nodemailer, { type Transporter } from "nodemailer";

declare global {
  var __keluhkampusMailer: Transporter | undefined;
}

export function isMailerConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

type Candidate = { address: string; port: number };

/**
 * Di hosting cPanel (CageFS + firewall) koneksi SMTP keluar dari aplikasi bisa gagal
 * (resolver kena EDNS, atau koneksi ke IP publik sendiri diblokir). Server email ada
 * di mesin yang sama, jadi beberapa jalur dicoba berurutan. Nama host tetap dipakai
 * untuk verifikasi sertifikat TLS (servername).
 */
async function candidates(host: string, port: number): Promise<Candidate[]> {
  const list: Candidate[] = [];
  if (isIP(host)) {
    list.push({ address: host, port });
  } else {
    try {
      const { address } = await lookup(host, { family: 4 });
      list.push({ address, port });
    } catch {
      // lanjut ke jalur lokal
    }
  }
  for (const p of [port, 465, 587, 25]) list.push({ address: "127.0.0.1", port: p });
  const seen = new Set<string>();
  return list.filter((c) => {
    const key = `${c.address}:${c.port}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function createTransport(host: string, c: Candidate): Transporter {
  return nodemailer.createTransport({
    host: c.address,
    port: c.port,
    secure: c.port === 465,
    requireTLS: c.port === 587,
    // Ke 127.0.0.1 lalu lintas tidak keluar mesin, sedangkan Exim lokal memakai sertifikat
    // hostname server (bukan mail.<domain>), jadi verifikasi sertifikat hanya dilewati untuk loopback.
    tls: c.address === "127.0.0.1" ? { rejectUnauthorized: false } : { servername: isIP(host) ? undefined : host },
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

function isConnectionError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return ["ESOCKET", "ECONNECTION", "ETIMEDOUT", "EDNS", "ECONNREFUSED"].includes(code ?? "");
}

export function getEmailFrom(): string {
  const from = (process.env.EMAIL_FROM || "").trim();
  const user = process.env.SMTP_USER;
  if (!from) return `KeluhKampus <${user}>`;
  // EMAIL_FROM boleh cuma nama ("KeluhKampus"); alamatnya diambil dari SMTP_USER.
  if (!from.includes("@")) return `${from.replace(/[<>"]/g, "")} <${user}>`;
  return from;
}

export async function sendMail(input: { to: string; subject: string; html: string; text: string }): Promise<void> {
  if (!isMailerConfigured()) throw new Error("SMTP belum dikonfigurasi (SMTP_HOST/SMTP_USER/SMTP_PASSWORD).");
  const message = { from: getEmailFrom(), to: input.to, subject: input.subject, html: input.html, text: input.text };

  if (globalThis.__keluhkampusMailer) {
    try {
      await globalThis.__keluhkampusMailer.sendMail(message);
      return;
    } catch (err) {
      globalThis.__keluhkampusMailer = undefined;
      if (!isConnectionError(err)) throw err;
    }
  }

  const host = String(process.env.SMTP_HOST);
  const port = Number(process.env.SMTP_PORT || 465);
  const errors: string[] = [];
  let lastCode: string | undefined;
  for (const c of await candidates(host, port)) {
    const transporter = createTransport(host, c);
    try {
      await transporter.sendMail(message);
      globalThis.__keluhkampusMailer = transporter;
      return;
    } catch (err) {
      const e = err as { code?: string; message?: string };
      lastCode = e?.code;
      errors.push(`${c.address}:${c.port} ${e?.code || ""} ${String(e?.message || "").slice(0, 80)}`);
      if (!isConnectionError(err)) break; // mis. EAUTH: password salah, jalur lain tidak membantu
    }
  }
  const error = new Error(`Gagal kirim email: ${errors.join(" | ")}`) as Error & { code?: string };
  error.code = lastCode;
  throw error;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export type OtpEmailKind = "verify" | "reset";

/** Kirim email kode OTP (verifikasi email atau atur ulang password). Melempar error kalau pengiriman gagal. */
export async function sendOtpEmail(to: string, code: string, kind: OtpEmailKind = "verify"): Promise<void> {
  if (!isMailerConfigured()) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SMTP belum dikonfigurasi, kode verifikasi tidak bisa dikirim.");
    }
    console.warn(`[email-otp] SMTP belum di-set. Kode (${kind}) untuk ${to}: ${code}`);
    return;
  }

  const reset = kind === "reset";
  const subject = reset ? "Kode atur ulang password KeluhKampus" : "Kode verifikasi KeluhKampus";
  const intro = reset ? "Kode untuk mengatur ulang password kamu:" : "Kode verifikasi kamu:";
  const ignore = reset
    ? "Kode berlaku 10 menit. Kalau kamu tidak meminta atur ulang password, abaikan email ini; password kamu tidak berubah."
    : "Kode berlaku 10 menit. Kalau kamu tidak meminta ini, abaikan email ini.";

  await sendMail({
    to,
    subject,
    text: `${intro} ${code}\n\n${ignore}`,
    html: `<p>${intro}</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${escapeHtml(code)}</p><p>${ignore}</p>`,
  });
}
