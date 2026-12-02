/**
 * Batas jumlah elemen per gambar diagram (satu sumber untuk validasi, prompt AI, dan pesan ke pengguna).
 *
 * Elemen yang melebihi batas TIDAK dibuang diam-diam: validasi menolak spec dengan pesan yang menyebut jumlahnya,
 * lalu AI diminta meringkas/memecah, dan bila tetap gagal pengguna diberi tahu penyebabnya (RENCANA bagian 36, U1).
 * Pemecahan otomatis menjadi beberapa gambar menyusul di tahap U3.
 */
export const UML_LIMITS = {
  flowSteps: 18,
  lanes: 5,
  actors: 6,
  usecases: 10,
  participants: 6,
  messages: 12,
  activations: 24,
  fragments: 6,
  notes: 8,
  elements: 18,
  relations: 36,
  members: 20,
} as const;

/** Pesan batas yang menyebut jumlah sebenarnya dan saran yang bisa dilakukan pengguna. */
export function overLimitMessage(what: string, count: number, max: number) {
  return `${what} berjumlah ${count}, batasnya ${max} per diagram agar tetap terbaca saat dicetak. Ringkas langkah yang mirip atau pecah menjadi beberapa diagram (mis. per fitur/skenario).`;
}
