/**
 * Pembagian halaman untuk hasil tool asisten Tugas.
 * Mesin AI memotong hasil tool di 14.000 karakter, sehingga daftar kelas besar dulu hilang di tengah tanpa bisa diambil.
 */
const PAGE_CHARS = 11_000;

export interface Page<T> { rows: T[]; info: { total: number; offset: number; ditampilkan: number; offsetBerikutnya: number | null; catatan?: string } }

export function pageRows<T>(all: readonly T[], offsetArg?: number, maxChars = PAGE_CHARS): Page<T> {
  const offset = Math.min(Math.max(Math.trunc(Number(offsetArg)) || 0, 0), all.length);
  const rows: T[] = [];
  let used = 0;
  for (const row of all.slice(offset)) {
    used += JSON.stringify(row).length + 1;
    if (rows.length && used > maxChars) break;
    rows.push(row);
  }
  const next = offset + rows.length;
  const more = next < all.length;
  return {
    rows,
    info: {
      total: all.length, offset, ditampilkan: rows.length, offsetBerikutnya: more ? next : null,
      ...(more ? { catatan: `Daftar belum lengkap. Panggil lagi dengan argumen yang sama dan offset=${next} untuk ${all.length - next} baris berikutnya.` } : {}),
    },
  };
}
