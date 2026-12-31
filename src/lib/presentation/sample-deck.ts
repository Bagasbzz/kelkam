/**
 * src/lib/presentation/sample-deck.ts
 * -----------------------------------------------------------------------------
 * Deck contoh untuk galeri template: satu isi yang sama (12 halaman, semua komposisi)
 * dirender dengan setiap template, sehingga pengguna melihat tampilan lengkap sebelum
 * memilih. Juga fungsi mengganti template deck yang sudah jadi tanpa AI.
 */
import { KIT_TEMPLATES } from "./kits";
import type { DeckDesign, PresentationDeck, PresentationSlide } from "./model";

export type KitTemplate = (typeof KIT_TEMPLATES)[number];

const sampleId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const slide = (n: number, layout: PresentationSlide["layout"], title: string, body: string[], eyebrow = ""): PresentationSlide =>
  ({ id: sampleId(n), layout, title, eyebrow, body, notes: "", source: "", locked: false });

/** Satu halaman untuk setiap komposisi yang dipakai AI, dengan isi contoh yang netral. */
export const SAMPLE_SLIDES: readonly PresentationSlide[] = [
  slide(1, "cover", "Sistem Informasi Peminjaman Buku", ["Studi kasus perpustakaan kampus", "Disusun oleh: Nama Mahasiswa", "Program studi: Sistem Informasi"], "Presentasi Tugas Akhir"),
  slide(2, "agenda", "Agenda", ["Latar belakang dan masalah", "Metode pengembangan", "Hasil dan pengujian", "Kesimpulan dan saran"]),
  slide(3, "section", "Latar Belakang", ["Mengapa pencatatan manual perlu diganti."], "01"),
  slide(4, "bullets", "Masalah yang ditemukan", ["Antrean panjang saat jam sibuk.", "Data peminjaman tercatat di buku tulis.", "Denda keterlambatan dihitung manual."]),
  slide(5, "photo", "Kondisi di lapangan", ["Foto atau tangkapan layar tampil di bingkai ini.", "Keterangan singkat mendampingi gambar."]),
  slide(6, "cards", "Komponen sistem", ["Katalog: pencarian buku per judul dan penulis.", "Sirkulasi: pinjam dan kembali dengan pindai kartu.", "Laporan: rekap bulanan otomatis."]),
  slide(7, "process", "Alur peminjaman", ["Cari: anggota mencari buku", "Pinjam: petugas memindai kartu", "Kembali: sistem menghitung denda", "Rekap: laporan dibuat otomatis"]),
  slide(8, "stats", "Hasil pengujian", ["24: skenario diuji", "100%: skenario lolos", "3 detik: rata-rata proses pinjam"]),
  slide(9, "compare", "Sebelum dan sesudah", ["Sebelum: pencatatan di buku besar, rekap memakan waktu.", "Sesudah: data tersimpan rapi, rekap sekali klik."]),
  slide(10, "figure", "Diagram aktivitas peminjaman", ["Gambar 3.2 Activity diagram peminjaman buku", "Diagram, flowchart, atau tabel dari laporan tampil utuh di sini."]),
  slide(11, "quote", "Sistem yang sederhana lebih mudah dipakai setiap hari.", ["Petugas perpustakaan"]),
  slide(12, "closing", "Terima kasih", ["Sesi tanya jawab"]),
];

export const findTemplate = (id: string): KitTemplate | undefined => KIT_TEMPLATES.find((template) => template.id === id);

/** Template yang sedang dipakai deck (setiap kit punya satu template). */
export function currentTemplate(deck: Pick<PresentationDeck, "design">): KitTemplate | undefined {
  return deck.design?.kit ? KIT_TEMPLATES.find((template) => template.kit === deck.design!.kit) : undefined;
}

/** Desain template baru; identitas deck (seed, institusi, logo) tetap. */
export function templateDesign(template: KitTemplate, previous?: DeckDesign): DeckDesign {
  return {
    ...template.design,
    seed: previous?.seed ?? 4000,
    ...(previous?.decor ? { decor: previous.decor } : {}),
    ...(previous?.institution ? { institution: previous.institution } : {}),
    ...(previous?.logo ? { logo: previous.logo } : {}),
  };
}

/** "Acak ulang dekorasi": susunan berikutnya selalu berbeda dari yang sedang tampil; isi dan warna tidak berubah. */
export function shuffleDecor(design: DeckDesign, seed = Math.floor(Math.random() * 1_000_000)): DeckDesign {
  return { ...design, seed, decor: ((design.decor ?? 0) + 1) % 1000 };
}

/** Deck contoh untuk satu template. Bila `deck` diberikan, pratinjau memakai slide pengguna sendiri. */
export function templatePreviewDeck(template: KitTemplate, deck?: PresentationDeck): PresentationDeck {
  if (deck) return { ...deck, design: templateDesign(template, deck.design) };
  return { id: sampleId(99), title: "Contoh tampilan", theme: "editorial", design: templateDesign(template), slides: [...SAMPLE_SLIDES] };
}

/** Ganti template seluruh deck tanpa AI: isi, urutan, gambar, dan posisi manual tetap. */
export function applyTemplate(deck: PresentationDeck, template: KitTemplate): PresentationDeck {
  return { ...deck, design: templateDesign(template, deck.design) };
}
