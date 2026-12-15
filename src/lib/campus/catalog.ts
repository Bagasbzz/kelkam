/**
 * Katalog kampus dengan logo resmi (file statis di public/kampus/<slug>.png, 512x512, latar transparan).
 * Profil pengguna cukup menyimpan `slug`; logo dipakai untuk sampul laporan dan presentasi.
 *
 * Sumber logo: Wikimedia Commons/Wikipedia dan situs resmi kampus. Logo adalah merek milik kampus
 * masing-masing dan hanya dipakai pada dokumen pengguna dari kampus tersebut. Kampus yang tidak ada
 * di daftar bisa mengunggah logonya sendiri di halaman Profil.
 */

export interface CampusEntry {
  slug: string;
  name: string;
  shortName: string;
  city: string;
  /** Path publik logo, mis. "/kampus/unsri.png". */
  logo: string;
}

const RAW: Array<Omit<CampusEntry, "logo">> = [
  { slug: "umpalembang", name: "Universitas Muhammadiyah Palembang", shortName: "UM Palembang", city: "Palembang" },
  // Palembang / Sumatera Selatan
  { slug: "unsri", name: "Universitas Sriwijaya", shortName: "Unsri", city: "Palembang" },
  { slug: "polsri", name: "Politeknik Negeri Sriwijaya", shortName: "Polsri", city: "Palembang" },
  // Nasional
  { slug: "unair", name: "Universitas Airlangga", shortName: "Unair", city: "Surabaya" },
  { slug: "unand", name: "Universitas Andalas", shortName: "Unand", city: "Padang" },
  { slug: "binus", name: "Universitas Bina Nusantara", shortName: "Binus", city: "Jakarta" },
  { slug: "ub", name: "Universitas Brawijaya", shortName: "UB", city: "Malang" },
  { slug: "undip", name: "Universitas Diponegoro", shortName: "Undip", city: "Semarang" },
  { slug: "ugm", name: "Universitas Gadjah Mada", shortName: "UGM", city: "Yogyakarta" },
  { slug: "unhas", name: "Universitas Hasanuddin", shortName: "Unhas", city: "Makassar" },
  { slug: "ipb", name: "IPB University (Institut Pertanian Bogor)", shortName: "IPB", city: "Bogor" },
  { slug: "itb", name: "Institut Teknologi Bandung", shortName: "ITB", city: "Bandung" },
  { slug: "its", name: "Institut Teknologi Sepuluh Nopember", shortName: "ITS", city: "Surabaya" },
  { slug: "ui", name: "Universitas Indonesia", shortName: "UI", city: "Depok" },
  { slug: "uii", name: "Universitas Islam Indonesia", shortName: "UII", city: "Yogyakarta" },
  { slug: "uin-jakarta", name: "UIN Syarif Hidayatullah Jakarta", shortName: "UIN Jakarta", city: "Tangerang Selatan" },
  { slug: "unej", name: "Universitas Jember", shortName: "Unej", city: "Jember" },
  { slug: "unila", name: "Universitas Lampung", shortName: "Unila", city: "Bandar Lampung" },
  { slug: "umj", name: "Universitas Muhammadiyah Jakarta", shortName: "UMJ", city: "Tangerang Selatan" },
  { slug: "umm", name: "Universitas Muhammadiyah Malang", shortName: "UMM", city: "Malang" },
  { slug: "uhamka", name: "Universitas Muhammadiyah Prof. Dr. Hamka", shortName: "Uhamka", city: "Jakarta" },
  { slug: "ums", name: "Universitas Muhammadiyah Surakarta", shortName: "UMS", city: "Surakarta" },
  { slug: "umy", name: "Universitas Muhammadiyah Yogyakarta", shortName: "UMY", city: "Yogyakarta" },
  { slug: "unj", name: "Universitas Negeri Jakarta", shortName: "UNJ", city: "Jakarta" },
  { slug: "um", name: "Universitas Negeri Malang", shortName: "UM", city: "Malang" },
  { slug: "uny", name: "Universitas Negeri Yogyakarta", shortName: "UNY", city: "Yogyakarta" },
  { slug: "unpad", name: "Universitas Padjadjaran", shortName: "Unpad", city: "Bandung" },
  { slug: "upi", name: "Universitas Pendidikan Indonesia", shortName: "UPI", city: "Bandung" },
  { slug: "uns", name: "Universitas Sebelas Maret", shortName: "UNS", city: "Surakarta" },
  { slug: "usu", name: "Universitas Sumatera Utara", shortName: "USU", city: "Medan" },
  { slug: "telkom", name: "Telkom University", shortName: "Tel-U", city: "Bandung" },
];

export const CAMPUS_CATALOG: readonly CampusEntry[] = RAW.map((c) => ({ ...c, logo: `/kampus/${c.slug}.png` }));

const BY_SLUG = new Map(CAMPUS_CATALOG.map((c) => [c.slug, c]));

export function findCampus(slug: string | null | undefined): CampusEntry | null {
  if (!slug) return null;
  return BY_SLUG.get(slug) ?? null;
}
