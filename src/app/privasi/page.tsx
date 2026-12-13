import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export const metadata = {
  title: "Kebijakan Privasi — KeluhKampus",
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:py-16">
      <Link
        href="/"
        className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-slate-500 hover:text-blue-600"
      >
        <ArrowLeft className="h-4 w-4" />
        Beranda
      </Link>

      <h1 className="mt-4 text-2xl font-black text-slate-900 md:text-3xl">Kebijakan Privasi</h1>
      <p className="mt-2 text-sm text-slate-500">Terakhir diperbarui: 13 Desember 2026.</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-700">
        <section>
          <h2 className="text-base font-bold text-slate-900">1. Data yang kami simpan</h2>
          <p className="mt-2">
            Saat kamu mendaftar atau masuk ke KeluhKampus, kami menyimpan: alamat email, nama (kalau diisi),
            password dalam bentuk hash (tidak pernah plaintext), dan aktivitas belajar kamu di aplikasi
            (misalnya tugas yang dikumpulkan, laporan yang dibuat, dan diagram yang disimpan). Kalau kamu masuk
            lewat Google, kami juga menyimpan ID akun Google kamu untuk menautkan akun, tanpa menyimpan password
            Google kamu.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">2. Untuk apa data ini dipakai</h2>
          <p className="mt-2">
            Data dipakai untuk menjalankan fitur aplikasi (login, tugas, laporan, diagram, dan fitur lain di
            KeluhKampus), mengirim kode verifikasi email, dan mencegah penyalahgunaan (mis. rate limiting).
            Kami tidak menjual data kamu ke pihak ketiga.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">3. Pihak ketiga</h2>
          <p className="mt-2">
            Kami memakai Resend untuk mengirim email verifikasi, dan Google untuk login (OAuth) kalau kamu
            memilih opsi itu. Masing-masing punya kebijakan privasi sendiri untuk data yang mereka proses atas
            nama kami.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">4. Keamanan</h2>
          <p className="mt-2">
            Password disimpan dalam bentuk hash argon2id, sesi login disimpan sebagai cookie httpOnly, dan kode
            verifikasi email disimpan dalam bentuk hash dengan masa berlaku terbatas.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">5. Hak kamu</h2>
          <p className="mt-2">
            Kamu bisa minta akun dan data kamu dihapus kapan saja dengan menghubungi kami lewat kontak di bawah.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">6. Kontak</h2>
          <p className="mt-2">
            Pertanyaan soal privasi bisa dikirim ke{" "}
            <a href="mailto:service@keluhkampus.my.id" className="font-bold text-blue-600 hover:underline">
              service@keluhkampus.my.id
            </a>
            .
          </p>
        </section>
      </div>
    </div>
  );
}
