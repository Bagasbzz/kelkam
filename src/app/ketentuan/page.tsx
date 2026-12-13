import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export const metadata = {
  title: "Syarat Layanan — KeluhKampus",
};

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:py-16">
      <Link
        href="/"
        className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-slate-500 hover:text-blue-600"
      >
        <ArrowLeft className="h-4 w-4" />
        Beranda
      </Link>

      <h1 className="mt-4 text-2xl font-black text-slate-900 md:text-3xl">Syarat Layanan</h1>
      <p className="mt-2 text-sm text-slate-500">Terakhir diperbarui: 13 Desember 2026.</p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-700">
        <section>
          <h2 className="text-base font-bold text-slate-900">1. Tentang KeluhKampus</h2>
          <p className="mt-2">
            KeluhKampus adalah aplikasi bantu belajar untuk mahasiswa: pengumpulan tugas, laporan, dan alat bantu
            lain. Dengan membuat akun, kamu setuju memakai layanan ini sesuai syarat di halaman ini dan
            kebijakan privasi kami.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">2. Akun</h2>
          <p className="mt-2">
            Kamu bertanggung jawab menjaga kerahasiaan password akun kamu. Satu akun hanya untuk satu orang.
            Kami berhak menonaktifkan akun yang dipakai untuk penyalahgunaan atau melanggar aturan kampus/hukum
            yang berlaku.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">3. Konten yang kamu unggah</h2>
          <p className="mt-2">
            Tugas, laporan, dan diagram yang kamu buat tetap milik kamu. Kami hanya menyimpannya untuk
            menjalankan fitur aplikasi (mis. ditampilkan kembali ke kamu, atau ke pengajar untuk fitur Tugas).
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">4. Batasan tanggung jawab</h2>
          <p className="mt-2">
            Layanan disediakan apa adanya (&quot;as is&quot;). Kami berusaha menjaga aplikasi tetap berjalan, tapi tidak
            menjamin bebas dari gangguan atau kesalahan.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">5. Perubahan</h2>
          <p className="mt-2">
            Syarat ini bisa berubah sewaktu-waktu. Perubahan signifikan akan diumumkan di aplikasi.
          </p>
        </section>
        <section>
          <h2 className="text-base font-bold text-slate-900">6. Kontak</h2>
          <p className="mt-2">
            Pertanyaan soal syarat layanan bisa dikirim ke{" "}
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
