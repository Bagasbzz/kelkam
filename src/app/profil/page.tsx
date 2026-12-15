"use client";

/**
 * /profil, Profil mahasiswa.
 * Data dipakai AI sebagai konteks (tidak perlu menanyakan nama/NIM/kampus lagi)
 * dan untuk mengisi sampul laporan dan presentasi, termasuk logo kampus.
 * API: GET/PUT /api/profile (src/app/api/profile/route.ts).
 */

import { useEffect, useMemo, useState } from "react";
import { Check, GraduationCap, Loader2, Search, Sparkles, Upload, UserRound, X } from "lucide-react";
import { authenticatedFetch, useAuth } from "@/components/AuthProvider";
import Button from "@/components/ui/Button";
import { CAMPUS_CATALOG, findCampus } from "@/lib/campus/catalog";

interface ProfileForm {
  fullName: string;
  studentId: string;
  campusSlug: string;
  campusName: string;
  customLogoFileId: string;
  faculty: string;
  program: string;
  degree: string;
  semester: string;
  entryYear: string;
  advisor: string;
  researchInterest: string;
  citationStyle: string;
  writingStyle: string;
  aiNotes: string;
}

const EMPTY: ProfileForm = {
  fullName: "", studentId: "", campusSlug: "", campusName: "", customLogoFileId: "", faculty: "", program: "",
  degree: "", semester: "", entryYear: "", advisor: "", researchInterest: "", citationStyle: "", writingStyle: "", aiNotes: "",
};

const inputClass = "w-full rounded-xl border border-slate-200 px-4 py-3 text-base outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 sm:text-sm";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-semibold text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

function Section({ icon: Icon, title, desc, children }: { icon: typeof UserRound; title: string; desc: string; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="mb-5 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><Icon className="h-5 w-5" /></span>
        <div>
          <h2 className="text-lg font-black text-slate-900">{title}</h2>
          <p className="text-sm text-slate-500">{desc}</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export default function ProfilePage() {
  const { user, loading } = useAuth();
  const [form, setForm] = useState<ProfileForm>(EMPTY);
  const [customLogoUrl, setCustomLogoUrl] = useState<string | null>(null);
  const [otherCampus, setOtherCampus] = useState(false);
  const [query, setQuery] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (loading || !user) return;
    let cancelled = false;
    (async () => {
      try {
        const resp = await authenticatedFetch("/api/profile", { cache: "no-store" });
        const json = await resp.json().catch(() => null);
        if (cancelled) return;
        const p = json?.profile;
        if (p) {
          setForm({
            fullName: p.fullName ?? "", studentId: p.studentId ?? "", campusSlug: p.campusSlug ?? "", campusName: p.campusName ?? "",
            customLogoFileId: p.customLogoFileId ?? "", faculty: p.faculty ?? "", program: p.program ?? "", degree: p.degree ?? "",
            semester: p.semester ? String(p.semester) : "", entryYear: p.entryYear ? String(p.entryYear) : "", advisor: p.advisor ?? "",
            researchInterest: p.researchInterest ?? "", citationStyle: p.citationStyle ?? "", writingStyle: p.writingStyle ?? "", aiNotes: p.aiNotes ?? "",
          });
          setOtherCampus(!p.campusSlug && Boolean(p.campusName || p.customLogoFileId));
          setCustomLogoUrl(p.customLogoFileId ? `/api/files/${p.customLogoFileId}` : null);
        } else if (user.name) {
          setForm((f) => ({ ...f, fullName: user.name || "" }));
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [loading, user]);

  const set = (key: keyof ProfileForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const selected = findCampus(form.campusSlug);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CAMPUS_CATALOG;
    return CAMPUS_CATALOG.filter((c) => `${c.name} ${c.shortName} ${c.city}`.toLowerCase().includes(q));
  }, [query]);
  const previewLogo = otherCampus ? customLogoUrl : selected?.logo ?? null;

  async function uploadLogo(file: File) {
    setNotice(null);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 4 * 1024 * 1024) {
      setNotice({ kind: "error", text: "Logo harus PNG, JPG, atau WEBP maksimal 4 MB." });
      return;
    }
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const resp = await authenticatedFetch("/api/files/upload", { method: "POST", body });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.success) throw new Error(json?.error || "Logo gagal diunggah.");
      setForm((f) => ({ ...f, customLogoFileId: json.data.fileId }));
      setCustomLogoUrl(`/api/files/${json.data.fileId}`);
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Logo gagal diunggah." });
    } finally {
      setUploading(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      const payload = {
        ...form,
        campusSlug: otherCampus ? "" : form.campusSlug,
        campusName: otherCampus ? form.campusName : "",
        customLogoFileId: otherCampus ? form.customLogoFileId : "",
        degree: form.degree || null,
        citationStyle: form.citationStyle || null,
        writingStyle: form.writingStyle || null,
      };
      const resp = await authenticatedFetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok || !json?.success) throw new Error(json?.error || "Profil gagal disimpan.");
      setNotice({ kind: "ok", text: "Profil tersimpan. AI dan sampul dokumen akan memakai data ini." });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Profil gagal disimpan." });
    } finally {
      setBusy(false);
    }
  }

  if (loading || (user && !loaded)) {
    return <div className="flex min-h-[calc(100dvh-72px)] items-center justify-center bg-slate-50"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>;
  }
  if (!user) {
    return <div className="flex min-h-[calc(100dvh-72px)] items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">Masuk dulu untuk mengisi profil.</div>;
  }

  return (
    <div className="min-h-[calc(100dvh-72px)] bg-slate-50 px-4 py-8 sm:py-12">
      <form onSubmit={save} className="mx-auto max-w-3xl space-y-5">
        <header className="flex items-center gap-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-white">
            {previewLogo
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={previewLogo} alt="Logo kampus" className="h-full w-full object-contain p-1.5" />
              : <GraduationCap className="h-7 w-7 text-slate-300" />}
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-black text-slate-900 md:text-3xl">Profil</h1>
            <p className="truncate text-sm text-slate-500">{user.email}</p>
          </div>
        </header>
        <p className="rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          Isi sekali, dipakai terus. AI tidak akan menanyakan nama, NIM, kampus, dan prodi lagi, dan sampul laporan serta presentasi terisi otomatis lengkap dengan logo kampus. Semua kolom opsional.
        </p>

        <Section icon={UserRound} title="Data diri" desc="Untuk sampul dan identitas penyusun.">
          <Field label="Nama lengkap"><input className={inputClass} value={form.fullName} onChange={set("fullName")} maxLength={120} autoComplete="name" placeholder="Nama sesuai KTM" /></Field>
          <Field label="NIM / NPM"><input className={inputClass} value={form.studentId} onChange={set("studentId")} maxLength={40} placeholder="mis. 242019001" /></Field>
        </Section>

        <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="mb-5 flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><GraduationCap className="h-5 w-5" /></span>
            <div>
              <h2 className="text-lg font-black text-slate-900">Kampus</h2>
              <p className="text-sm text-slate-500">Logo kampus dipasang otomatis di sampul.</p>
            </div>
          </div>

          {!otherCampus ? (
            <>
              <div className="relative mb-3">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input className={`${inputClass} pl-10`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari kampus atau kota" />
              </div>
              <div className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {matches.map((c) => {
                  const active = c.slug === form.campusSlug;
                  return (
                    <button
                      key={c.slug}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, campusSlug: active ? "" : c.slug }))}
                      className={`flex items-center gap-3 rounded-2xl border p-2.5 text-left transition ${active ? "border-blue-500 bg-blue-50 ring-2 ring-blue-100" : "border-slate-200 hover:border-blue-300 hover:bg-slate-50"}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={c.logo} alt="" className="h-10 w-10 shrink-0 object-contain" loading="lazy" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-slate-800">{c.name}</span>
                        <span className="block truncate text-xs text-slate-500">{c.shortName} · {c.city}</span>
                      </span>
                      {active && <Check className="h-4 w-4 shrink-0 text-blue-600" />}
                    </button>
                  );
                })}
                {!matches.length && <p className="col-span-full py-6 text-center text-sm text-slate-500">Kampus tidak ada di daftar.</p>}
              </div>
              <button type="button" onClick={() => setOtherCampus(true)} className="mt-3 text-sm font-bold text-blue-600 hover:underline">
                Kampus saya tidak ada di daftar
              </button>
            </>
          ) : (
            <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
              <Field label="Nama kampus"><input className={inputClass} value={form.campusName} onChange={set("campusName")} maxLength={160} placeholder="mis. Universitas ..." /></Field>
              <div className="flex items-center gap-3">
                <label className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 ${uploading ? "pointer-events-none opacity-60" : ""}`}>
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {form.customLogoFileId ? "Ganti logo" : "Unggah logo"}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadLogo(f); e.target.value = ""; }} />
                </label>
                {form.customLogoFileId && (
                  <button type="button" aria-label="Hapus logo" onClick={() => { setForm((f) => ({ ...f, customLogoFileId: "" })); setCustomLogoUrl(null); }} className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-4 w-4" /></button>
                )}
              </div>
              <button type="button" onClick={() => setOtherCampus(false)} className="text-left text-sm font-bold text-blue-600 hover:underline sm:col-span-2">
                Pilih dari daftar kampus
              </button>
            </div>
          )}

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Field label="Fakultas"><input className={inputClass} value={form.faculty} onChange={set("faculty")} maxLength={160} placeholder="mis. Teknik" /></Field>
            <Field label="Program studi"><input className={inputClass} value={form.program} onChange={set("program")} maxLength={160} placeholder="mis. Teknik Informatika" /></Field>
            <Field label="Jenjang">
              <select className={inputClass} value={form.degree} onChange={set("degree")}>
                <option value="">Pilih</option>
                {["D3", "D4", "S1", "S2", "S3"].map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Semester"><input className={inputClass} inputMode="numeric" value={form.semester} onChange={(e) => setForm((f) => ({ ...f, semester: e.target.value.replace(/\D/g, "").slice(0, 2) }))} placeholder="5" /></Field>
              <Field label="Angkatan"><input className={inputClass} inputMode="numeric" value={form.entryYear} onChange={(e) => setForm((f) => ({ ...f, entryYear: e.target.value.replace(/\D/g, "").slice(0, 4) }))} placeholder="2023" /></Field>
            </div>
            <Field label="Dosen pembimbing / pengampu" hint="Dipakai di sampul bila tidak disebut lain."><input className={inputClass} value={form.advisor} onChange={set("advisor")} maxLength={160} /></Field>
            <Field label="Minat atau topik"><input className={inputClass} value={form.researchInterest} onChange={set("researchInterest")} maxLength={300} placeholder="mis. machine learning, UMKM" /></Field>
          </div>
        </section>

        <Section icon={Sparkles} title="Preferensi AI" desc="Bawaan saat AI menulis untuk kamu.">
          <Field label="Gaya sitasi">
            <select className={inputClass} value={form.citationStyle} onChange={set("citationStyle")}>
              <option value="">Ikuti permintaan tiap dokumen</option>
              {["APA", "APA 7", "IEEE", "Harvard", "Vancouver"].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Gaya tulisan">
            <select className={inputClass} value={form.writingStyle} onChange={set("writingStyle")}>
              <option value="">Bebas</option>
              <option value="ringkas">Ringkas</option>
              <option value="formal">Formal</option>
              <option value="akademik">Akademik</option>
            </select>
          </Field>
          <div className="sm:col-span-2">
            <Field label="Catatan untuk AI" hint={`${form.aiNotes.length}/1000. Mis. ketentuan dosen yang selalu berlaku, bahasa yang disukai.`}>
              <textarea className={`${inputClass} min-h-24`} value={form.aiNotes} onChange={set("aiNotes")} maxLength={1000} />
            </Field>
          </div>
        </Section>

        {notice && (
          <p role={notice.kind === "error" ? "alert" : "status"} className={`rounded-xl px-4 py-3 text-sm font-semibold ${notice.kind === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>
            {notice.text}
          </p>
        )}
        <div className="sticky bottom-4 flex justify-end">
          <Button type="submit" variant="primary" size="md" icon={Check} isLoading={busy} disabled={busy || uploading} className="shadow-lg">
            {busy ? "Menyimpan…" : "Simpan profil"}
          </Button>
        </div>
      </form>
    </div>
  );
}
