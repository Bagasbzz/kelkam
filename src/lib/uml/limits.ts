/**
 * Batas jumlah elemen per diagram (satu sumber untuk validasi, prompt AI, dan pesan ke pengguna).
 *
 * Elemen yang melebihi batas TIDAK dibuang diam-diam: validasi menolak spec dengan pesan yang menyebut jumlahnya,
 * lalu AI diminta meringkas/memecah, dan bila tetap gagal pengguna diberi tahu penyebabnya (RENCANA bagian 36, U1).
 *
 * Sejak U3 diagram yang terlalu kecil saat dicetak dipecah otomatis menjadi beberapa gambar (`print.ts`), jadi batas
 * dinaikkan. Batas yang tersisa menjaga isi diagram tetap masuk akal dan jawaban AI tidak terpotong (6.000 token).
 * Peserta sequence dan lane tidak dinaikkan: masalahnya lebar gambar, dan memecah ke bawah tidak menolong.
 */
export const UML_LIMITS = {
  flowSteps: 26,
  lanes: 5,
  actors: 8,
  usecases: 16,
  participants: 6,
  messages: 20,
  activations: 32,
  fragments: 8,
  notes: 10,
  elements: 26,
  relations: 52,
  members: 20,
} as const;

/** Pesan batas yang menyebut jumlah sebenarnya dan saran yang bisa dilakukan pengguna. */
export function overLimitMessage(what: string, count: number, max: number) {
  return `${what} berjumlah ${count}, batasnya ${max} per diagram agar isinya tetap jelas. Ringkas langkah yang mirip atau pecah menjadi beberapa diagram (mis. per fitur/skenario).`;
}
