/** Preferensi gambar AI per presentasi. Gambar AI memakai kuota, jadi tanpa pilihan pengguna tidak ada yang dibuat. */
export const AI_IMAGE_PREFERENCES = ["ask", "auto", "off"] as const;
export type AiImagePreference = (typeof AI_IMAGE_PREFERENCES)[number];

const NO = "(?:tanpa|jangan|(?:tidak|tak|gak|ga|nggak|enggak|ngga)\\s+(?:usah|perlu|pakai|pake|mau|ingin|butuh|menggunakan))";
// "Jangan hapus gambar AI" bukan penolakan gambar AI.
const BETWEEN = "(?:(?!hapus|hilang|buang|ubah|ganti|lepas)[^.;\\n]){0,40}";
const DECLINES = new RegExp(`\\b${NO}\\b${BETWEEN}\\b(?:gambar|ilustrasi|foto)\\s+(?:buatan\\s+|dari\\s+|hasil\\s+)?ai\\b`, "i");
const NO_PICTURES = /\btanpa\s+(?:gambar|ilustrasi)\b(?!\s+(?:dari|dokumen|bahan|laporan|buatan))/i;

/** Pengguna menulis bahwa presentasinya tidak memakai gambar AI. */
export const declinesAiImages = (message: string) => DECLINES.test(message) || NO_PICTURES.test(message);
