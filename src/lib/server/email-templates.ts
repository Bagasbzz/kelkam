/**
 * src/lib/server/email-templates.ts
 * -----------------------------------------------------------------------------
 * Template email transaksional KeluhKampus (kode OTP verifikasi & atur ulang
 * password). HTML berbasis tabel + inline style supaya tampil rapi di Gmail,
 * Outlook, dan aplikasi email HP. Logo dimuat dari situs (PNG, karena SVG tidak
 * didukung Gmail); kalau gambar diblokir, nama "KeluhKampus" tetap terbaca.
 * -----------------------------------------------------------------------------
 */

export type OtpEmailKind = "verify" | "reset";

const BRAND = "#2563eb";
const INK = "#0f172a";
const MUTED = "#64748b";
const LINE = "#e2e8f0";

function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://keluhkampus.id").replace(/\/$/, "");
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

interface OtpCopy {
  subject: string;
  preheader: string;
  heading: string;
  lead: string;
  ignore: string;
}

function copyFor(kind: OtpEmailKind, code: string): OtpCopy {
  if (kind === "reset") {
    return {
      subject: `${code} adalah kode atur ulang password KeluhKampus`,
      preheader: `Pakai kode ${code} untuk membuat password baru. Berlaku 10 menit.`,
      heading: "Atur ulang password",
      lead: "Kami menerima permintaan untuk mengatur ulang password akun KeluhKampus kamu. Masukkan kode berikut di halaman atur ulang password.",
      ignore: "Tidak merasa meminta ini? Abaikan email ini. Password kamu tidak berubah selama kode ini tidak dipakai.",
    };
  }
  return {
    subject: `${code} adalah kode verifikasi KeluhKampus`,
    preheader: `Kode verifikasi kamu ${code}. Berlaku 10 menit.`,
    heading: "Verifikasi email kamu",
    lead: "Satu langkah lagi. Masukkan kode berikut untuk memastikan email ini milik kamu, lalu akun KeluhKampus kamu siap dipakai.",
    ignore: "Tidak merasa mendaftar atau masuk ke KeluhKampus? Abaikan email ini, tidak ada yang berubah pada akun kamu.",
  };
}

export function renderOtpEmail(kind: OtpEmailKind, code: string): { subject: string; text: string; html: string } {
  const c = copyFor(kind, code);
  const url = siteUrl();
  const host = url.replace(/^https?:\/\//, "");
  const year = new Date().getFullYear();
  const digits = escapeHtml(code).split("").join("&#8202;");

  const text = [
    "KeluhKampus",
    "",
    c.heading,
    "",
    c.lead,
    "",
    `Kode: ${code}`,
    "Berlaku 10 menit. Jangan bagikan kode ini kepada siapa pun, termasuk yang mengaku dari KeluhKampus.",
    "",
    c.ignore,
    "",
    `${host}, email otomatis, mohon tidak dibalas.`,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(c.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(c.preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f5f9;">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
        <tr>
          <td style="padding:0 4px 20px 4px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="vertical-align:middle;padding-right:10px;">
                  <img src="${url}/email/logo.png" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px;">
                </td>
                <td style="vertical-align:middle;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:19px;font-weight:800;color:${INK};letter-spacing:-0.2px;">
                  Keluh<span style="color:${BRAND};">Kampus</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;overflow:hidden;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr><td style="height:4px;line-height:4px;font-size:0;background:${BRAND};">&nbsp;</td></tr>
              <tr>
                <td style="padding:36px 36px 8px 36px;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
                  <h1 style="margin:0 0 12px 0;font-size:24px;line-height:1.3;font-weight:800;color:${INK};">${escapeHtml(c.heading)}</h1>
                  <p style="margin:0;font-size:15px;line-height:1.65;color:#334155;">${escapeHtml(c.lead)}</p>
                </td>
              </tr>
              <tr>
                <td align="center" style="padding:28px 36px 8px 36px;">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:14px;">
                    <tr>
                      <td align="center" style="padding:20px 32px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:36px;line-height:1;font-weight:700;letter-spacing:10px;color:${INK};">${digits}</td>
                    </tr>
                  </table>
                  <p style="margin:14px 0 0 0;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;color:${MUTED};">Berlaku <strong style="color:${INK};">10 menit</strong></p>
                </td>
              </tr>
              <tr>
                <td style="padding:24px 36px 0 36px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f8fafc;border-radius:12px;">
                    <tr>
                      <td style="padding:14px 16px;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.6;color:#475569;">
                        <strong style="color:${INK};">Jaga kerahasiaan kode ini.</strong> Tim KeluhKampus tidak pernah meminta kode lewat chat, telepon, atau media sosial.
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
              <tr>
                <td style="padding:20px 36px 36px 36px;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.6;color:${MUTED};">
                  ${escapeHtml(c.ignore)}
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:24px 16px 0 16px;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.7;color:#94a3b8;">
            <a href="${url}" style="color:${MUTED};text-decoration:none;font-weight:600;">${escapeHtml(host)}</a>
            &nbsp;·&nbsp;<a href="${url}/privasi" style="color:#94a3b8;text-decoration:underline;">Privasi</a>
            &nbsp;·&nbsp;<a href="${url}/ketentuan" style="color:#94a3b8;text-decoration:underline;">Ketentuan</a><br>
            Email otomatis, mohon tidak dibalas. &copy; ${year} KeluhKampus
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  return { subject: c.subject, text, html };
}
