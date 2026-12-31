# Rencana & Progres Pengembangan keluhkampus

> **Untuk AI/pengembang berikutnya:** baca file ini dulu sebelum mengerjakan apa pun.
> File ini adalah catatan resmi rencana, keputusan pemilik, dan progres. Setiap ada keputusan
> baru atau pekerjaan selesai, **perbarui file ini** (bagian Keputusan, Tahapan, dan Log Progres).
>
> Aturan dari pemilik: tahap rancangan **bukan izin implementasi**. Jangan ubah kode, database,
> atau konfigurasi untuk fitur di bawah sampai pemilik meminta secara eksplisit.

Terakhir diperbarui: 2026-12-31

---

## 1. Konteks proyek

- Situs: https://keluhkampus.my.id, repo `Bagasbzz/kelkam`, branch `main`.
- Stack: Next.js 16 (App Router), React 19, Prisma + PostgreSQL, hosting Jagoan Hosting (cPanel, Passenger).
- Deploy: push ke `main` → GitHub Actions (tes, build, upload, restart, verifikasi rilis). Lihat `DEPLOYMENT.md`.
- Pemilik & satu-satunya super admin: **hensellbagas@gmail.com**. Saat ini belum ada dosen/asdos; pengguna lain hanya beberapa user biasa.
- AI: penyedia token pihak ketiga (Mindaku, OpenAI-compatible) yang jauh lebih murah dari harga resmi
  (pemilik membeli 1 USD kredit ≈ Rp1.000). Biaya AI saat ini ditanggung pemilik.
- Prioritas bisnis sekarang: **mengumpulkan pengguna, biarkan mereka mencoba dengan bebas**. Batas pemakaian dan
  fitur berbayar disiapkan nanti, dinyalakan kapan saja oleh pemilik.

## 2. Temuan kondisi sistem (per 2026-11-07)

### Autentikasi
- Email + sandi (argon2id), JWT HS256 30 hari di cookie httpOnly, sesi tersimpan di tabel `sessions` (bisa dicabut).
  Role dibaca dari DB tiap request (`src/lib/server/auth.ts` → `getCurrentUser`), bukan dari browser.
- **Tidak ada OTP / verifikasi email** dan tidak ada layanan pengiriman email. Tidak ada "lupa sandi" mandiri.

### Role (RISIKO TINGGI, belum diperbaiki)
- Hanya ada `USER` dan `ADMIN` (`prisma/schema.prisma` enum `UserRole`). `ADMIN` dipakai untuk asdos/dosen (Tugas)
  **dan** admin global sekaligus.
- Setiap `ADMIN` bisa memakai `/api/admin/users` untuk **reset sandi siapa pun (termasuk super admin)** dan
  menjadikan orang lain `ADMIN`. Juga bisa membuka db-health, waitlist, insights global.
- Super admin "ditetapkan" lewat `prisma/seed.ts` yang mencocokkan teks email lalu set role `ADMIN`.
- Halaman admin di `/tugas/admin694` (path tersembunyi; API tetap dicek `requireAdmin` di server).
- Saat ini aman secara praktis karena satu-satunya `ADMIN` adalah pemilik, tetapi wajib diperbaiki sebelum
  ada dosen/asdos yang diberi akses.

### Maintenance & subdomain
- Belum ada mode maintenance. Tidak ada subdomain admin di kode.

### Data untuk analitik
- Ada: `users.created_at`, `agent_runs` (tool, pemilik, waktu, langkah), `report_jobs.tokens_used`, `image_jobs`,
  riwayat chat Laporan (`report_messages`) & Presentasi (di metadata proyek), file unggahan.
- Belum ada: kunjungan halaman, `last_seen`, riwayat login (baris sesi dihapus saat logout), feedback kepuasan.
- Token aktual dari provider hanya dicatat di sebagian fitur (laporan, UML).
- Anggaran AI harian: `src/lib/server/ai-budget.ts`, ledger file di `uploads/.ai-budget/` (pemilik di-hash),
  isinya **cadangan perkiraan**, bukan tagihan aktual.

## 3. Keputusan pemilik

| # | Topik | Keputusan | Status |
|---|---|---|---|
| K1 | Batas per pengguna | **Belum dipakai.** User bebas. Nanti bisa dinyalakan, lalu mungkin premium. | Diterapkan 2026-11-07 (lihat Log) |
| K2 | Saklar batas & premium | Dirancang terpisah (rem global selalu aktif, kuota on/off, premium on/off bergantung kuota). Pemilik belum memutuskan detail. | Rancangan |
| K3 | Satuan kuota (per pemakaian tool / kredit / token) | **Rupiah saldo** (keputusan pemilik 2026-11-11): batas global dan per pengguna ditulis dalam rupiah, diatur dari panel super admin, periode harian/mingguan/bulanan. Kurs Mindaku 1 USD = Rp1.000 (batas Rp50.000 = kredit 50 USD). Token input/output dihitung sistem dari tabel harga per model. Lihat bagian 21. | Diterapkan 2026-11-11 |
| K4 | Akses isi prompt | Boleh keduanya: ringkasan tema keluhan **dan** isi mentah bila pemilik meminta. Akses mentah hanya super admin, tercatat (audit), ada masa simpan. | Disetujui |
| K5 | Identitas super admin | Dikunci ke ID akun di DB + role, bukan teks email; ditambah 2FA atau login Google yang terikat. | Disetujui |
| K6 | Login sandi setelah ada Google | Tetap ada. | Disetujui |
| K7 | Analitik | Tabel milik sendiri dulu (bukan GA/Plausible). | Disetujui |
| K8 | Proses AI saat maintenance | **Dijeda**, bukan dibiarkan selesai. | Disetujui |
| K9 | Pembayaran premium | **Manual**: QRIS → pengguna unggah bukti bayar → bisa chat WA pemilik → pemilik verifikasi & aktifkan manual. Belum pakai payment gateway. | Disetujui (arah) |
| K10 | Akun lama tanpa verifikasi email | **Keputusan final 2026-12-13** (lebih sederhana dari usulan awal): login lama yang belum verifikasi email akan diminta OTP email di login berikutnya (bukan dipaksa ganti email/daftar ulang). Login Google pertama dengan email sama → akun **ditautkan otomatis**, TANPA cabut sesi lama dan TANPA paksa reset sandi (beda dari usulan awal). Lihat bagian 39. | Selesai dikerjakan 2026-12-13 |
| K11 | Subdomain admin | **Pakai subdomain khusus super admin** (keputusan pemilik 2026-11-10) untuk mengurus Tugas dan seluruh sistem (analitik, akun, maintenance), terpisah dari admin Tugas `/tugas/admin694` (admin course/pengajar). Dikerjakan bersama Tahap 1 (role) dan Tahap 4 (dashboard). | Disetujui |
| K12 | Anggaran rem darurat AI | Default sementara 200 juta unit, 20.000 panggilan, 300 gambar per hari untuk seluruh situs (bisa diubah via env). | Sementara, perlu konfirmasi |
| K13 | Jenis sumber Laporan | Tambah: buku & bab buku, skripsi/tesis/preprint, dokumen resmi/regulasi, artikel web/berita tepercaya (selain jurnal/prosiding). Tiap jenis punya verifikasi sendiri (DOI, ISBN, domain tepercaya). | Disetujui 2026-11-09 |
| K14 | Urutan & pencarian web | Bertahap: buku + skripsi dulu (gratis). Dokumen resmi & web menyusul setelah pemilik mendaftar kunci API pencarian web (Brave/Tavily). | Disetujui 2026-11-09 |
| K15 | Tampilan sumber | Chip filter "Semua · Jurnal · Buku · Resmi · Web · Skripsi" + jumlah, label warna jenis di tiap kartu. | Disetujui 2026-11-09 |
| K16 | Campuran sumber | AI mencari semua jenis sesuai topik, jurnal tetap mayoritas; pengguna bisa minta lewat chat ("tambah buku", "jurnal saja"). | Disetujui 2026-11-09 |
| K17 | Audit gagal setelah batas putaran | Hasil tetap dikirim **disertai catatan masalah yang tersisa**. | Disetujui 2026-11-09 |
| K18 | Putaran audit | Maksimal **2** siklus audit → perbaiki → audit ulang. | Disetujui 2026-11-09 |
| K19 | Tampilan selama audit | Pengguna hanya melihat **progres**; isi baru muncul setelah lulus audit (atau batas putaran habis, K17). | Disetujui 2026-11-09 |
| K20 | Urutan audit | **Laporan dulu**, Presentasi di tahap berikutnya. | Disetujui 2026-11-09 |
| K21 | Font presentasi | Font unik (Google Fonts, OFL) **ditanam ke PPTX**. | Disetujui 2026-11-12 ("oke mulai eksekusi pertahap", sesuai rekomendasi) |
| K22 | Gambar AI per presentasi | Maks. **8** (2 latar + 3–5 elemen + 1–2 gambar utama), untuk Fase 3. | Disetujui 2026-11-12 (sesuai usulan) |
| K23 | Animasi bawaan | **Koreksi pemilik 2026-11-15:** animasi **wajib ditanyakan** ke pengguna (mau animasi slide atau tidak, dan bila mau yang bagaimana). Bila pengguna menolak **atau tidak menjawab → tanpa animasi (none)**. (Sebelumnya: default Halus — dibatalkan.) | Dikoreksi 2026-11-15 |
| K24 | Provider AI | **Kembali sepenuhnya ke MindAku.** Rencana Sumopod (bagian 25) dibatalkan, termasuk `AI_MODEL_VISION` (keputusan diperbarui 2026-11-28). Env diubah sendiri oleh pemilik; AI tidak boleh mengubah env. | Disetujui 2026-11-28 |
| K25 | Id model | Belum diganti (tetap `claude-sonnet-5`). | Disetujui 2026-11-28 |
| K26 | Hemat cache AI | Kerjakan perbaikan 1–4 sekaligus di branch terpisah (bagian 26). | Disetujui 2026-11-28 |
| K27 | Cache MindAku | Tidak bisa dimatikan (jawaban admin MindAku 2026-11-29). Hemat dengan memakai ulang awal prompt dan memperkecil prompt. Audit laporan: kerjakan usulan 1, 2, 3 (bagian 28). | Disetujui 2026-11-29 |
| K28 | Ilustrasi Laporan | **Tidak dibuat otomatis** (gpt-image-2 $1 per gambar, setara seluruh teks laporan). Placeholder tetap; gambar dibuat bila pengguna meminta lewat asisten Laporan (bagian 30). | Disetujui 2026-11-29 |
| K29 | Penyedia gambar | Konfigurasi gambar dipisah dari teks (`AI_IMAGE_BASE_URL`, `AI_IMAGE_API_KEY`, `AI_MODEL_IMAGE`; env diisi pemilik). Mutu dreamshaper-8-lcm (gratis di z0ne) diuji dulu oleh pemilik sebelum dipakai. | Disetujui 2026-11-29 |
| K30 | Batas output bab | Bab Laporan mode lengkap 8.000 → 16.000 token, turun otomatis ke 8.000 bila provider menolak (bagian 30). | Disetujui 2026-11-29 |
| K31 | Batas output Presentasi & Diagram | Auditor Presentasi 2.000 → 4.000 token + JSON terpotong diselamatkan; spec UML 2.800 → 6.000; spec diagram konsep 1.800 → 4.000. Tujuannya mengurangi panggilan perbaikan/cadangan, bukan mengurangi mutu (bagian 31). | Disetujui 2026-11-30 |
| K32 | Aturan cetak diagram | **Dikunci** sesuai contoh `contoh-diagram-baru.docx` (bagian 36.3): teks kotak ≥ 10 pt, teks garis ≥ 9 pt, audit kerapian wajib 0 masalah, diagram besar memakai **keduanya** (AI merencanakan per modul/skenario, sequence maks. 4–5 peserta + pemecahan otomatis sebagai cadangan). Urutan kerja U1 → U3 → U2. | Disetujui 2026-12-02 ("oke bisa eksekusi") |
| K33 | Status laporan yang belum lengkap | Menggantikan bagian K17 "dikirim dengan catatan": file tetap bisa diunduh, tetapi bila masih ada [ISI DATA], klaim tanpa sumber, atau sitasi tanpa pasangan, statusnya **"Draf belum lengkap"** dan asisten menanyakan datanya. Data tidak pernah dikarang. | Pemilik menyerahkan pilihan ke rekomendasi (2026-12-31) |
| K34 | Gambar AI di Presentasi | Menggantikan pembuatan otomatis setelah "Gunakan hasil ini". Pilihan disimpan **per presentasi**: Tanya dulu (bawaan), Buat otomatis, atau Tanpa gambar AI. Kuota tidak dipotong tanpa persetujuan. Pesan seperti "tanpa gambar AI" langsung mematikannya; AI tidak bisa menyalakannya kembali. | Diminta di brief pemilik (bug 9, 2026-12-31) |
| K35 | Ukuran huruf minimum isi Presentasi | Isi slide paling kecil **14 pt**. Yang tidak muat dipecah ke slide lanjutan: pada hasil AI, dan pada file PPTX yang diunduh (presentasi tersimpan tidak berubah). Keterangan gambar tetap 12 pt. Kotak yang ukurannya diatur sendiri oleh pengguna dihormati. |
| K36 | Slide yang gagal pemeriksaan visual | Diperbaiki sendiri oleh sistem bila bisa. Sisanya dikembalikan ke AI paling banyak dua kali, lalu diserahkan dengan catatan yang jujur (sejalan dengan K17). Hanya slide bermasalah yang disentuh. |
| K38 | Penilaian massal oleh AI Tugas | AI bekerja sampai selesai tanpa admin mengetik "lanjut". Batas per proses khusus Tugas: 150 langkah, 400 tool, 8 tool per langkah. Perintah menilai/menyimpan berlaku selama sesi chat, sampai admin melarang. Jumlah nilai tersimpan selalu dihitung dari database. | Dikerjakan 2026-12-31, lihat bagian 47 |

## 4. Rancangan ringkas per fitur

### A. Batas pemakaian & premium
- Tiga lapis: **rem biaya global** (selalu aktif) · **kuota pengguna** (saklar) · **premium** (saklar, hanya bisa nyala jika kuota nyala).
- Super admin selalu dikecualikan dari kuota.
- Teknis: pindahkan ledger dari file ke tabel DB, cadangkan dulu lalu koreksi dengan token aktual; tabel `settings`
  (saklar), `plans`, `subscriptions`, `payments` (bukti transfer manual + status verifikasi).
- Alur premium manual (K9): halaman paket → instruksi QRIS → unggah bukti → status "menunggu verifikasi" →
  super admin setujui/tolak di dashboard → masa aktif berjalan.

### B. Login Google
- **Selesai dikerjakan 2026-12-13, lihat bagian 39.** OAuth/OpenID: Google mengembalikan email terverifikasi + `sub`; disimpan di tabel `auth_accounts`; sesi tetap memakai cookie yang ada.
- Tidak butuh email berdomain keluhkampus. Halaman kebijakan privasi & syarat layanan sudah dibuat (`/privasi`, `/ketentuan`).
- Email sistem (OTP verifikasi) dikirim lewat Resend, dari domain `keluhkampus.my.id` yang sudah ada.

### C. Analitik
- Definisi: **kunjungan** = halaman dibuka (termasuk tamu) · **login** = peristiwa masuk · **aktif** = akun yang memakai tool
  (harian/mingguan/bulanan) · **online** = ada aktivitas 2–5 menit terakhir · **kembali** = aktif ≥2 hari berbeda.
- Tabel baru: `activity_events`, `login_events`, kolom `users.last_seen_at`, `ai_usage` (token aktual + estimasi biaya,
  diberi label jelas). Mulai mencatat lebih awal karena data tidak bisa diisi mundur.
- Feedback sengaja (👍/👎, form "laporkan masalah") dipisah dari kesimpulan AI atas percakapan (tema agregat).

### D. Role & super admin
- Role baru: `USER`, `PENGAJAR`, `SUPER_ADMIN`. `ADMIN` lama → `PENGAJAR`; hanya akun pemilik → `SUPER_ADMIN`.
- Super admin dikunci ke `SUPER_ADMIN_USER_ID` (env server) **dan** kolom role; tidak ada endpoint yang bisa memberi role ini.
- Helper terpisah: `requireSuperAdmin`, `requirePengajar`, izin per mata kuliah. Pengajar tidak bisa reset sandi orang lain atau ubah role.
- Penguatan: 2FA/Google terikat, sesi super admin lebih pendek, konfirmasi ulang aksi sensitif, log audit admin.

### E. Mode maintenance
- Saklar di DB (tanpa deploy ulang). Ditegakkan di gateway `src/proxy.ts` (halaman → halaman maintenance, API → 503)
  dan di helper auth server sebagai lapis kedua. Pengecualian hanya untuk sesi DB dengan role `SUPER_ADMIN`.
- Proses latar (agent run, report job, image job, cron) dicek sebelum langkah berikutnya → **dijeda** (K8).

## 5. Tahapan pengerjaan

| Tahap | Isi | Status |
|---|---|---|
| 0 | Lepas batas AI per pengguna (user bebas), rem global dinaikkan | ✅ Selesai 2026-11-07 |
| 1 | Role `SUPER_ADMIN`/`PENGAJAR` + tutup celah reset sandi & ubah role + log audit | ✅ 2026-11-11 (versi tanpa ubah enum DB, lihat bagian 19) |
| 2 | Tabel `settings` (saklar) + mode maintenance (dibangun, posisi mati) | ✅ 2026-11-11 (bagian 22), saklar di /superadmin |
| 3 | Pencatatan data: aktivitas, login, last_seen, token aktual, feedback 👍/👎 | ✅ Kode selesai 2026-11-10; aktif setelah SQL `database-hotfix-2026-11-10-analytics.sql` dijalankan |
| 4 | Dashboard analitik ringkasan + detail pengguna | ✅ 2026-11-11 (bagian 22): tren 30 hari, retensi, online, /superadmin/pengguna + detail |
| 5 | Mesin kuota di DB (posisi mati) | ✅ 2026-11-11 dalam bentuk batas biaya rupiah (bagian 21), posisi mati sampai diaktifkan di panel |
| 6 | Paket premium + pembayaran manual QRIS (posisi mati) | Belum mulai |
| 7 | Halaman kebijakan privasi & syarat layanan, lalu login Google (+ layanan email bila perlu) | ✅ 2026-12-13 (bagian 39): OTP email asli via Resend + login Google |

## 6. Pertanyaan terbuka untuk pemilik
1. K3: satuan kuota yang paling mudah dipahami pengguna (perlu contoh konkret saat dibahas).
2. K10: setuju akun lama tidak dipaksa verifikasi dan ditautkan saat login Google pertama?
3. K11: setuju tanpa subdomain admin?
4. K12: berapa anggaran AI maksimum per hari/bulan yang nyaman? (dipakai untuk rem darurat)
5. Apakah respons API Mindaku menyertakan jumlah token (`usage`) dan apakah ada daftar harga per model?
   Akan dicek teknis saat Tahap 3.

## 7. Log progres

### 2026-11-07
- Presentasi diubah menjadi chat AI bergaya Laporan (commit `6757c2e`, deploy run #145 sukses):
  AI membaca bahan/laporan sendiri, menyusun rencana, template, usulan gambar dengan persetujuan; tombol
  "Buat presentasi dari laporan ini" di Laporan; mode Chat AI / Edit slide.
- Ditemukan: chat Presentasi terhenti "Batas pemakaian AI tercapai" karena batas harian per pengguna bawaan
  (600 ribu unit, 100 panggilan, 3 gambar) dari commit `844dd00` (2026-11-02).
- **Tahap 0:** batas per pengguna dimatikan secara default (`AI_USER_LIMITS_ENABLED` harus `true` untuk menyalakan);
  rem global dinaikkan ke 200 juta unit / 20.000 panggilan / 300 gambar per hari (env `AI_DAILY_*_GLOBAL`
  tetap bisa menimpa). File: `src/lib/server/ai-budget.ts`, tes di `scripts/security-ai.test.ts`.
- Rancangan fitur A–E disusun dan didiskusikan; keputusan dicatat di bagian 3.
- Perbaikan chat Presentasi yang gagal "Layanan AI belum dapat menyelesaikan permintaan": langkah terakhir menulis
  seluruh deck dalam satu jawaban melewati batas waktu ±90 detik per langkah server. Sekarang AI menulis slide
  bertahap lewat tool `writeSlides` (maks. 4 slide per panggilan, draft disimpan di meta run sehingga aman saat
  segmen server berganti), lalu `finishDeck` merakit deck. `commit_deck` ditolak pada chat. Langkah chat maks. 20.
  Proyek baru tidak lagi mengirim slide contoh ke AI. File: `presentasi/repository.ts`, `chat.ts`, `assistant.ts`.
- Permintaan pemilik berikutnya (belum dikerjakan): desain PPT harus unik per generate, bukan sekadar mengisi
  teks ke template. Lihat bagian 8.

## 8. Presentasi: desain unik per generate (permintaan 2026-11-07)

Keluhan pemilik: hasil PPT hanya mengisi teks ke template yang tersedia, dan templatenya masih dianggap jelek.
Yang diinginkan: setiap generate menghasilkan desain khusus, yaitu ilustrasi/objek yang relevan dengan topik,
warna dan latar yang disesuaikan, gambar dari laporan dimasukkan rapi, serta logo kampus bila ada.

### Referensi pemilik (dari chat Kilo Code 2026-11-02 s/d 11-07)
- Target kualitas: seperti **Gamma AI** dan template **Canva**, bukan template khas ChatGPT/Claude.
  Tidak hanya untuk sidang; juga presentasi makalah di kelas dan materi sederhana.
- Link Canva yang dikirim: https://www.canva.com/templates/EAFs0Ab5APE/ ,
  https://www.canva.com/templates/EAHLHupW5w0/ , https://www.canva.com/templates/EAGp4cMIF34/
- Screenshot contoh (5 Nov): (1) "Bisnis Presentasi" putih-biru: foto besar dalam bingkai heksagon/diagonal,
  bidang biru tegas dan garis kuning; (2) "Desainer Grafis": latar hitam, judul raksasa hijau lime dengan foto
  cutout orang menembus teks; (3) "Tugas Kelompok" putih-kuning: kolase cutout halftone (tangan, buku, puzzle),
  tekstur kertas, blob kuning, label pil hitam; (4) hitam-merah: blok gradien abstrak, tipografi bersih.
- Kesimpulan: yang membuat contoh itu bagus adalah **gambar/foto berukuran besar yang relevan**, **komposisi
  berani** (bingkai bentuk, teks raksasa, kolase), dan **dekorasi** (blob, halftone, garis, kutipan, pil).
  Renderer saat ini hanya punya 5 layout, motif garis sederhana, dan palet tetap, serta gambar baru muncul
  jika pengguna membuatnya manual.

### Usulan arah (menunggu persetujuan pemilik)
1. Gambar AI menjadi bagian inti: setiap deck otomatis dibuatkan 3–6 gambar (foto ilustratif/cutout) sesuai
   topik setelah slide tersusun; slide tampil dulu, gambar menyusul. Bisa dimatikan pengguna.
2. Gaya per deck dibuat AI: warna utama/aksen/latar (dengan pengecekan kontras), pasangan font aman PPTX,
   dan keluarga bentuk (geometris tegas, kolase halftone, gelap-gradien, minimal, organik).
3. Pustaka komposisi baru ±15–20 layout ala Canva: foto dalam bingkai heksagon/diagonal/lingkaran, judul
   raksasa + cutout, kolase, angka besar, perbandingan, kutipan, slide gambar laporan (gambar + keterangan
   "Gambar x.y"), dll. Dekorasi ditempatkan dengan variasi terkendali (seed per deck) sehingga tiap generate berbeda.
4. Gambar dari laporan dimasukkan rapi di layout khusus; logo kampus sebagai aset deck (unggah atau dari bahan),
   tampil di sampul dan kecil di slide lain.
5. Ekspor PPTX: bingkai bentuk dirender menjadi PNG agar sama dengan pratinjau; teks tetap bisa diedit.
- Ditolak: AI menulis SVG/HTML bebas per slide (hasil tidak konsisten, lambat/kena batas waktu, sulit diekspor
  ke PPTX yang bisa diedit, risiko keamanan).
- Usulan urutan: (a) gaya per deck + layout & dekorasi baru + slide gambar laporan + logo,
  (b) gambar AI otomatis, (c) kesamaan ekspor PPTX.

### 2026-11-09
- **Perbaikan Laporan rusak** (semua bab berisi "respons AI gagal", sumber 0, tanpa gambar):
  - Asisten kembali wajib mencari sumber (`findSources` tiap query, lalu `selectSources`) setelah membuat rencana;
    `startExecution` ditolak bila belum ada sumber tercentang. Panduan jumlah bab per jenis dokumen dikembalikan.
  - Laporan penuh kembali memakai diagram/ilustrasi secara bawaan (`diagrams: include`), kecuali pengguna menolak.
  - Penulisan bab: bila streaming gagal/kosong di provider, otomatis mencoba permintaan biasa (tanpa stream).
  - Penanda lama `[SISTEM] ... Tulis jawaban akhir SEKARANG` di riwayat run dibuang agar AI tidak menganggapnya injeksi.
  - File: `laporan/assistant.ts`, `report/report-intent.ts`, `report/generate-report.ts`, `agent-runs/engine.ts`.
- Desain presentasi baru (bagian 8) sedang dikerjakan di lokal: `src/lib/presentation/design.ts` (renderer 12 komposisi,
  10 gaya contoh, warna/font per deck, bingkai foto, logo). Belum di-commit; integrasi AI (`setPlan.design`) belum.
- **Desain presentasi baru dirilis** (bagian 8, tahap a): renderer `src/lib/presentation/design.ts` dengan 11 komposisi
  (cover, section, agenda, bullets, photo, quote, stats, process, compare, figure, closing), 10 gaya contoh,
  warna/font/bingkai per deck dari `setPlan.design`, seed acak tiap generate, logo kampus, foto berbingkai
  (ellipse/poligon, juga di PPTX). Diagram laporan yang disetujui dijadikan PNG saat "Buat presentasi dari laporan"
  dan AI menanyakan dulu sebelum memasukkannya (layout figure). Tab Tampilan: pilih gaya + "Variasi tata letak lain".
  Belum: gambar AI otomatis tanpa klik (masih lewat tombol "Buat gambar" di Rencana).
- Catatan biaya: sesi Claude Code yang panjang (konteks ±685 ribu token) mahal per langkah; mulai sesi baru per tugas
  dan jangan ganti model di tengah sesi.
- **Sumber Laporan diperluas (K13–K16, tahap 1 selesai, commit `da75d82`, belum di-push/deploy):**
  - Jenis sumber baru di `src/lib/references/source-kind.ts`: `journal`, `book`, `thesis` (skripsi/tesis/preprint),
    `official` (laporan lembaga ber-DOI), `web` (belum dicari). Klasifikasi dari tipe publikasi OpenAlex/Crossref/Semantic Scholar.
  - Buku: `src/lib/references/books.ts` (Google Books dengan ISBN, cadangan Open Library) + buku/bab buku ber-DOI dari Crossref.
    Google Books tanpa kunci sering kena 429 (kuota bersama); isi env `GOOGLE_BOOKS_API_KEY` (gratis) agar stabil.
  - Verifikasi per jenis (`verifiedBy`): DOI Crossref, ISBN Google Books, katalog Open Library, atau tercatat di OpenAlex
    (skripsi/preprint, termasuk DOI DataCite). Ulasan Choice (DOI 10.5860/choice) dibuang.
  - Campuran bawaan: jurnal mayoritas (tiap jenis lain maks. ±1/4, total non-jurnal maks. 40%); syarat SINTA/Scopus → hanya jurnal + buku.
    AI bisa memakai `findSources.kinds` dan menyimpan preferensi user di `brief.sourceKinds`.
  - Sitasi APA per jenis (buku, bab buku "Dalam ...", tesis/preprint berlabel, buku tanpa penulis → judul di depan);
    daftar pustaka (`generate-report.ts` `referenceEntry`) tidak lagi menandai buku "DOI belum tersedia".
  - UI tab Sumber: chip filter Semua/Jurnal/Buku/Skripsi/Resmi + jumlah, label warna per kartu, pilih/hapus per filter,
    cek jurnal (SINTA/Scopus) hanya untuk jurnal.
  - Tes: `scripts/source-kind.test.ts`; seluruh tes lulus, typecheck bersih. Tampilan belum dicek di browser (butuh login + DB).
  - Tahap 2 (belum): regulasi/dokumen resmi + artikel web via API pencarian web (Brave/Tavily) setelah pemilik mendaftar kunci.

## 9. Audit AI sebelum hasil sampai ke pengguna (permintaan 2026-11-09, RANCANGAN)

Permintaan pemilik: untuk Laporan dan Presentasi, setelah AI selesai mengerjakan, hasil jangan langsung diberikan.
Sistem membaca ulang seluruh isi, lalu **AI auditor khusus** memeriksa terhadap semua aturan, permintaan pengguna, dan
rencana yang disetujui. Jika belum benar → diperbaiki lalu diaudit ulang. Hasil baru dikirim setelah auditor menyetujui.

Kondisi sekarang: Laporan sudah punya audit per bab (`auditChapter`, hanya mode lengkap, satu kali, tanpa vonis
lulus/gagal dan tanpa melihat dokumen utuh). Presentasi belum punya audit.

Usulan (disetujui arahnya 2026-11-09, K17–K20; implementasi belum dimulai):
1. Pemeriksaan otomatis tanpa AI (Laporan: semua bab rencana ada, sitasi hanya dari sumber tercentang, tidak ada
   placeholder `[ISI DATA ...]`, gambar ada, penomoran; PPT: jumlah slide, slide kosong, teks meluber, gambar).
2. AI auditor terpisah (`AI_MODEL_REVIEW`, beda dari model penulis) membaca permintaan awal, brief, rencana disetujui,
   aturan kampus, dan hasil utuh → JSON vonis LULUS/PERBAIKI + daftar masalah (lokasi, tingkat).
3. Perbaikan terarah hanya pada bab/slide bermasalah, lalu audit ulang; maks. 2 putaran (K18); jika masih gagal,
   kirim dengan catatan masalah tersisa (K17).
4. UI: status "Sedang diaudit (putaran n/2)", isi disembunyikan sampai selesai (K19); hasil diberi label "Lolos audit"
   + ringkasan perbaikan. Berlaku di semua mode, termasuk ringkas.
5. Urutan: Laporan dulu (perluas `auditChapter` + step audit akhir di `report-jobs.ts`), lalu Presentasi (K20).

### Status
- **Laporan: selesai 2026-11-09, commit `245c52c`, sudah di-push.**
  - `src/lib/report/final-review.ts`: `checkReportLocally` (bab hilang, placeholder gagal/terpotong, `[ISI DATA]`,
    heading kosong, sitasi di luar sumber terpilih, jumlah sumber dikutip) + `reviewReport` (AI_MODEL_REVIEW, JSON vonis,
    vonis dihitung dari tingkat masalah, bukan kata "lulus" dari model; bila AI gagal → vonis dari cek otomatis, ditandai).
  - `report-jobs.ts`: step baru `review:<n>` (selalu ada di akhir, semua mode) dan `fix:<n>:<idx>` yang ditambahkan dinamis.
    Review menolak → fix untuk bab bermasalah (bukan placeholder) + `review:<n+1>`; maks. 2 putaran perbaikan.
    Step gerbang mutu tidak dihitung dalam batas 30 langkah/40 percobaan penulisan. Bab final = fix terakhir > audit bab > tulisan.
  - Perbaikan memakai `auditChapter(..., auditorIssues)` (prompt prioritas temuan auditor, guard placeholder/penyusutan tetap).
  - Payload job kini membawa `auditContext` (10 pesan terakhir pengguna, catatan brief, target panjang, bahasa, syarat jurnal).
  - Job publik punya `review` (berjalan/lulus/catatan + masalah tersisa). Chat otomatis menulis "Lolos audit akhir" atau
    "Catatan audit akhir" + daftar masalah (K17). Draft tetap baru muncul setelah job selesai (K19).
  - UI `ReportJobProgress`: teks "Auditor AI sedang memeriksa…", info putaran, kotak hijau lolos / kuning catatan.
  - Tes: `scripts/final-review.test.ts`; 323 tes lulus, typecheck bersih. Belum diuji ujung-ke-ujung dengan AI sungguhan
    dan DB (butuh server), tampilan belum dicek di browser.
  - Biaya: tiap laporan +1 s.d. 3 panggilan auditor (Sonnet, input = seluruh laporan) + perbaikan per bab bermasalah.
- **Presentasi: belum mulai** (tahap berikutnya sesuai K20).

## 10. Presentasi: tampilan tidak boleh mirip PPT GPT/Claude (permintaan 2026-11-09)

Keluhan pemilik (dengan contoh 5 PPTX buatan GPT/Claude): elemen masih sama persis dengan PPT AI pada umumnya,
hanya sampul yang cukup bagus dan fotonya kosong padahal Word yang dikirim berisi logo, masih ada em dash,
latar/motif belum unik per generate, UI editor kurang rapi. Diminta hemat token.

Ciri PPT AI dari contoh: agenda "01/02" dalam kotak membulat, kartu bernomor dengan bilah warna di atas + bayangan,
label pil di atas judul, palet hijau/emas/krem, Calibri/Cambria, em dash di judul ("BAB I — ..."), tanpa foto.

Yang dikerjakan (selesai 2026-11-09):
- `src/lib/presentation/motifs.ts`: 9 keluarga motif generatif (contour, confetti, rings, mosaic, terrain, stripes,
  orbit, grain, arcs) + 5 latar (plain, split, glow, band, corner). Seed deck memilih keluarga, latar, dan "gen" gaya
  (kartu: tiles/columns/stagger; penanda poin: glyph/bar/ring/lead; eyebrow: caps/rule/tag; agenda: rule/stack/outline;
  warna latar condong ke warna utama). Semua parameter (jumlah, ukuran, posisi) diacak dari seed, tetap bentuk asli PPTX.
- `design.ts`: kartu bernomor + bilah + bayangan, nomor bulat di poin, kotak "01" di agenda, dan pil eyebrow diganti
  varian di atas. Sampul tanpa foto menampilkan logo besar (bila ada) atau seni motif; sampul juga diberi lapisan motif.
- Em dash: `noDash` di renderer, `stripDashes` saat hasil AI disimpan (judul/isi/catatan slide; sumber tetap kutipan asli)
  dan pada hasil akhir Laporan; aturan "TANDA BACA" di prompt chat. Diperbaiki juga bug prompt: `${LAYOUT_GUIDE}`
  sebelumnya terkirim sebagai teks mentah (bukan daftar layout).
- Logo: gambar yang tertanam di bahan DOCX/PPTX/PDF diekstrak (`material-images.ts`, maks. 6, PNG/JPEG), disimpan
  sebagai file pengguna, gambar pertama yang hampir persegi ditandai "kemungkinan logo kampus" dan otomatis dipakai
  sebagai `design.logo`. Untuk "Buat presentasi dari laporan", gambar dari bahan DOCX/PDF Laporan ikut diekstrak.
- Gambar AI otomatis (keputusan pemilik, mengubah aturan lama "gambar hanya setelah klik"): setelah "Gunakan hasil ini",
  server memulai gambar sampul (usulan slide 1 dibuat bila AI tidak mengusulkan) + maks. 2 usulan lain; panel rencana
  memasang gambar yang selesai ke slide yang masih kosong. Biaya: hingga 3 gambar per deck.
- UI editor: bilah hasil AI dibuat ringkas (tanpa notifikasi ganda), area kerja abu lembut, thumbnail lebih rapat dengan
  sudut membulat dan penanda aktif, kanvas lebih menonjol.
- Belum dicek di browser (butuh login + DB); render dicek lewat contact sheet lokal untuk 3 seed berbeda.
- Belum: audit AI untuk Presentasi (K20), gambar otomatis hanya terpasang saat panel Rencana (mode Chat AI) terbuka.

## 11. Perbaikan: semua bab Laporan "respons AI gagal" (2026-11-09, kedua kali)

- Gejala: DOCX berisi sampul + judul bab saja, setiap bab "[ISI BAB ...: respons AI gagal]", tanpa daftar pustaka.
- Penyebab yang ditemukan di kode: client OpenAI dibuat dengan `timeout: 35_000`. Penulisan bab (`streamChapter`) tidak
  memberi timeout sendiri, jadi permintaan biasa (cadangan bila streaming ditolak/kosong) selalu terputus di 35 detik,
  padahal satu bab 1500-2500 kata butuh jauh lebih lama. Cadangan streaming kedua juga masih mengirim `stream_options`
  yang sering ditolak gateway (HTTP 400). Hasilnya dua percobaan gagal lalu bab diisi placeholder.
- Perbaikan: semua panggilan penulisan bab memakai batas waktu bab (maks. 200 detik); urutan coba: streaming lengkap →
  streaming polos (tanpa `stream_options`/`reasoning_effort`) → permintaan biasa. Penyebab dari provider kini tercatat
  di log job ("Streaming ... ditolak provider: HTTP ...", "Permintaan AI gagal: ...") dan disebut di pesan selesai.
  Timeout juga dinaikkan untuk revisi laporan (100 dtk), olah data (100 dtk), dan diagram UML/konsep (90 dtk).
- Belum terverifikasi langsung di server (kunci AI hanya ada di server). Bila masih gagal, baca log job: pesan provider
  di sana menunjukkan apakah masalahnya model/kunci/kuota di sisi Mindaku.
- Lanjutan: audit keamanan `844dd00` (2026-11-02) juga menurunkan batas job Laporan. Dikembalikan sebagian:
  percobaan per bab 2 → 4, maks. bagian outline 10 → 20, total langkah 30 → 60, total percobaan 40 → 120
  (`report-jobs.ts`, tes `security-ai.test.ts` disesuaikan). Rem biaya global tetap aktif.

## 12. SEO, keterbacaan AI, panduan interaktif, audit PPT (2026-11-10)

Permintaan pemilik: semua fitur mudah ditemukan di Google dan bisa dijelaskan dengan benar oleh asisten AI
(AI Overview, ChatGPT, Claude); Laporan dan PPT paling depan; mode panduan ala onboarding; audit AI untuk PPT.

- Satu sumber data fitur: `src/lib/seo/site.ts` (deskripsi, keunggulan, langkah, FAQ). Dipakai oleh:
  halaman publik `/fitur` dan `/fitur/laporan-ai`, `/fitur/ppt-ai` (HowTo, FAQPage, SoftwareApplication, Breadcrumb
  JSON-LD), beranda (seksi "Kenapa mahasiswa memakai keluhkampus" + FAQ, JSON-LD), `/llms.txt` (ringkasan untuk AI),
  `sitemap.xml`, `robots.txt` (crawler AI diizinkan, `/api`, `/login`, admin tidak diindeks), gambar OpenGraph.
- Metadata per halaman (`layout.tsx` per rute, canonical, OpenGraph). `/dashboard` dan `/studio` noindex karena wajib login;
  halaman fitur publik yang diindeks.
- Navbar & beranda: Laporan dan Presentasi paling depan dengan label "Unggulan" dan tautan "Pelajari cara kerja".
  Beranda dipecah: `src/app/page.tsx` (server, SEO) + `src/components/home/HomeClient.tsx` (interaktif).
- Panduan interaktif `src/components/ui/GuidedTour.tsx`: sorot elemen (`data-tour`), Kembali/Lanjut/Lewati, panah
  keyboard, Esc; muncul sekali pada kunjungan pertama, lewat `?panduan=1`, atau tombol "Cara pakai?" di kanan bawah.
  Langkah di `src/lib/client/tours.ts` (Laporan 7 langkah, Presentasi 6 langkah).
- Audit AI Presentasi `src/lib/server/presentasi/deck-review.ts`: saat finishDeck, cek otomatis (slide kosong/padat,
  judul ganda, layout berulang, jumlah slide vs rencana) + auditor AI_MODEL_REVIEW. Ditolak → temuan dikembalikan ke AI
  penulis untuk diperbaiki dengan writeSlides, maks. 2 putaran (`deckAuditRound` di meta run), lalu diserahkan dengan
  catatan (K17). Auditor gagal → hanya cek otomatis.
- Tes 324 lulus, typecheck bersih. Belum dicek di browser; build diverifikasi oleh CI saat push.
- Saran lanjutan untuk pemilik: daftarkan situs di Google Search Console dan kirim sitemap.

## 13. Pertanyaan pemilik 2026-11-10: batas panjang bab dan rem biaya global (RANCANGAN, belum dikerjakan)

- Panjang bab saat ini: target 1500-2500 kata, satu langkah job per bab (maks. ±5 menit, output per panggilan maks.
  8000 token, 3 lanjutan) sehingga satu bab mentok sekitar 25-30 halaman. Usulan: panjang mengikuti kebutuhan, bab dipecah
  per sub-bab (4.1, 4.2, ...) dan tiap sub-bab satu langkah job, target kata dihitung dari target halaman pengguna;
  auditor akhir membaca per bab agar laporan ratusan halaman tetap bisa diaudit.
- Rem global: 200 juta unit, 20.000 panggilan, 300 gambar per hari. Unit dihitung dari BYTE (bukan token) dan model
  review dikali 5, jadi perkiraannya 3-4x lebih tinggi dari pemakaian nyata. Perkiraan kasar: satu skripsi 5 bab penuh
  (tulis + audit bab + audit akhir + chat) ±5-9 juta unit, artinya rem habis setelah ±20-40 skripsi/hari.
  Usulan: hitung unit dari perkiraan token (bukan byte) dan tentukan rem dari anggaran rupiah harian pemilik.
- **Dikerjakan 2026-11-10 (pemilik: "kerjakan dua-duanya"; anggaran rupiah harian belum disebut):**
  - Rem biaya: unit kini dihitung dari perkiraan token (byte/3), bukan byte; batas tetap 200 juta unit/hari, artinya
    kapasitas nyata naik ±3x (perkiraan ±60-120 skripsi penuh/hari). Batas konteks per panggilan tetap 300 ribu byte.
    Angka bisa diubah lewat env `AI_DAILY_UNITS_GLOBAL` setelah pemilik menentukan anggaran rupiah.
  - Rencana bab: `subsections` dan `targetPages` per bab (planner diberi panduan panjang wajar per jenis dokumen,
    tanpa batas atas tetap). `planChapterParts`: bab > ±13 halaman dipecah per sub-bab, tiap bagian ≤3000 kata satu
    langkah job (step `part:<sectionId>:<n>`), maks. 40 bagian per bab; bagian berikutnya menerima ekor teks bagian
    sebelumnya agar menyambung. Batas job: 150 langkah, 400 percobaan.
  - Auditor akhir membaca laporan utuh per batch paralel (120 ribu karakter/batch, maks. 8 batch ≈ 300+ halaman).
    Bab panjang tidak ditulis ulang otomatis oleh perbaikan; temuannya menjadi catatan. Audit per bab hanya untuk bab
    satu langkah.

## 14. Perbaikan 2026-11-10: bab kosong, chat timeout, sumber berkurang, matriks penelitian

- Akar masalah bab "0 kata"/timeout: audit `844dd00` mengganti penulis utama menjadi model cepat (`AI_MODEL_DEFAULT =
  AI_MODEL_FAST`) dan menghapus pengaman model lambat (gpt-5/6 yang 0 token dalam 60 dtk), sehingga env model ikut
  dipakai apa adanya. Dikembalikan: penulis = `AI_MODEL` (bawaan claude-sonnet-5), review = `AI_MODEL_REVIEW` ||
  `AI_MODEL_LARGE` || penulis, cepat = `AI_MODEL_FAST`; nama gpt-5/6 dipetakan ke bawaan. Agen chat Laporan/PPT juga
  kembali memakai model penulis.
- Diagnostik: `GET /api/admin/ai-check` (admin) mengetes tiap model (waktu token pertama, total, error provider).
- Sumber: `findSources` menerima `queries` (2-4 query dicari paralel), hasil per query maks. 25, sumber per sesi maks. 150,
  referensi ke penulis maks. 150. Target jumlah sumber per jenis dokumen di prompt (skripsi 40-70 atau sesuai dosen).
  Penurunan sebelumnya: pencarian berurutan satu query per langkah sehingga run terpotong batas waktu.
- Matriks penelitian terdahulu (`setResearchMatrix`, disimpan di `plan.researchMatrix`): AI menanyakan dulu (tidak untuk
  tugas biasa), memilih 5-8 jurnal utama dari sumber tercentang; peneliti/tahun/judul diisi sistem dari data sumber;
  ditampilkan di tab Rencana dengan research gap dan novelty; dipakai penulis di Pendahuluan, Tinjauan Pustaka (tabel
  Penelitian Terdahulu), dan Pembahasan.
- Hasil `/api/admin/ai-check` (2026-11-10, gateway Mindaku `vip-api.mind-aku.my.id`, env AI_MODEL=claude-sonnet-5,
  AI_MODEL_FAST=deepseek-v4-pro, AI_MODEL_REVIEW=claude-sonnet-5): claude-sonnet-5 dengan max_tokens 300 → 0 karakter isi,
  finish=length (token habis untuk thinking tersembunyi); deepseek-v4-pro normal (teks pertama 3,7 dtk).
  Tindakan: (1) permintaan non-stream yang isinya kosong otomatis diulang sekali dengan model cepat (`client.ts`),
  penulisan bab ikut memakai jalur ini; (2) max_tokens bab dinaikkan ke 8000 (ringkas 2400) untuk ruang thinking;
  (3) ai-check kini juga menguji varian Claude (max_tokens 300 vs 1500, reasoning_effort low/none, thinking disabled)
  untuk memilih parameter yang mematikan thinking.

## 15. Perbaikan pengumpulan Tugas: NIM dan nama roster (2026-11-10)

- Kasus: mahasiswa (Suci Sania) punya 2 akun dan pernah mengumpulkan dari keduanya. Aturan audit keamanan mengikat NIM ke
  akun yang pernah mengumpulkan; karena NIM-nya tercatat di dua akun, KEDUA akun ditolak ("NIM ini sudah terikat ke akun
  mahasiswa lain"). Perbaikan: akun yang sudah pernah mengumpulkan dengan NIM itu tetap boleh; akun baru yang belum pernah
  memakai NIM tersebut tetap ditolak (perlindungan dari pemakaian NIM orang lain).
- Nama roster terlalu ketat (harus persis). Sekarang `namesMatch`: singkatan umum (M., Muh., Moh., Mhd., Muhamad,
  Mohammad, Achmad, St.), inisial, nama sebagian ("Suci" ~ "Suci Sania"), salah ketik satu huruf; tetap menolak nama
  orang lain. Nama yang disimpan tetap nama di roster.
- Mahasiswa yang lupa akun lamanya: admin cukup "Reset sandi" akun lama di Daftar akun, lalu mahasiswa login dengan akun itu.

## 16. Perbaikan chat Laporan gagal "AI tidak mengirim jawaban lengkap" (2026-11-10)

- ai-check terbaru: claude-sonnet-5 normal dengan max_tokens 1500 (teks pertama ±3 dtk); kegagalan sebelumnya hanya karena
  uji max_tokens 300. Jadi Claude tidak bermasalah.
- Penyebab chat gagal: saat run mendekati batas langkah/40 tool (banyak pencarian sumber), langkah "jawaban akhir" dipaksa
  memakai model cepat (deepseek-v4-pro) dengan 4000 token; model itu menghabiskan token untuk reasoning sehingga jawaban
  terpotong, dan langkah akhir yang terpotong langsung menggagalkan seluruh run. Perbaikan (`agent-runs/engine.ts`):
  jawaban akhir memakai model run (Claude), 6000 token, dan jawaban akhir terpotong yang sudah berisi teks diterima.
- Sumber didominasi buku (29 jurnal, 43 buku): kuota campuran dulu mengisi slot kosong dengan buku. Sekarang slot kosong
  tidak diisi non-jurnal (maks. ±25% per jenis, 40% total per query), jurnal tetap mayoritas.
- Keputusan pemilik 2026-11-10: fokus utama jurnal; cari semaksimal mungkin semua jurnal relevan, jangan memaksa jurnal
  melenceng; sumber lain hanya pelengkap terbaik. Diterapkan: kandidat per penyedia dinaikkan (Semantic Scholar/OpenAlex 50,
  Crossref 40), verifikasi DOI maks. 45 per query, saringan relevansi (minimal sepertiga kata kunci query di judul/abstrak),
  non-jurnal maks. ±30% per query (tiap jenis ±20%), prompt menegaskan jurnal dominan. Uji langsung: query Inggris
  14 hasil (10 jurnal, 4 preprint), query Indonesia 8 jurnal.
- Masih gagal setelah perbaikan di atas: agen Laporan dibatasi 4000 token output per langkah, sedangkan rencana bab dengan
  sub-bab, pencarian multi-query, dan matriks penelitian butuh argumen tool panjang → respons terpotong 3x → gagal.
  Perbaikan: `maxTokens` agen Laporan 8000; event mencatat "terpotong batas token".
- Lanjut otomatis (permintaan pemilik): run yang sudah menghasilkan kemajuan (ada hasil tool berhasil) dan berhenti karena
  respons kosong/terpotong atau batas langkah diteruskan otomatis maks. 2 kali (+10 langkah tiap kali, event
  "Melanjutkan otomatis (n/2)"). Gangguan provider tetap berhenti setelah 3 kegagalan berturut-turut.

## 17. Tahap 3 pencatatan data (2026-11-10)

- Tabel baru (tanpa mengubah tabel users): `activity_events` (kunjungan halaman, termasuk tamu lewat cookie acak
  `kk_vid`, tanpa IP), `user_presence` (terakhir aktif, ditulis maks. tiap 5 menit dari `getCurrentUser`), `login_events`
  (login & daftar), `ai_usage` (per panggilan AI: pemilik, operasi, model, token input/output; `actual=true` bila dari
  `usage` provider, termasuk streaming lewat clone respons), `feedbacks` (👍/👎 + komentar per jawaban AI).
- Migrasi: `prisma/migrations/20261110000000_analytics` dan file manual `database-hotfix-2026-11-10-analytics.sql`
  (deploy tidak menjalankan migrasi; jalankan di phpPgAdmin). Semua pencatatan dibungkus try/catch, jadi kode aman
  walau SQL belum dijalankan. `/api/admin/db-health` ikut mengecek 5 tabel ini.
- Pencatat: `src/lib/server/analytics.ts`, `POST /api/track` (publik di proxy, rate limit 120/menit per pengunjung),
  `PageTracker` di layout, `recordLogin` di login/register, `recordAiUsage` di `budgetedAiFetch`,
  `POST /api/feedback` + `FeedbackButtons` di chat Laporan dan Presentasi.
- Berikutnya: Tahap 4 dashboard analitik (membaca tabel-tabel ini).

## 18. Catatan 2026-11-10 malam

- Teks hero beranda dikembalikan ke aslinya ("Bantuan tugas kuliah di satu tempat" + subjudul lama); pemilik tidak ingin
  teks lama diganti tanpa diminta. Kartu unggulan Laporan/Presentasi tetap.
- Run chat Laporan tampil "Berjalan (langkah 1/20)" 76 menit: dimulai 19.51 tepat saat restart deploy; proses lama
  terus memperpanjang lock tanpa kemajuan. Ditambah watchdog di `agent-runs/engine.ts`: tanpa kemajuan > 5 menit,
  heartbeat berhenti dan run dilepas untuk diteruskan proses lain.
- Pemilik ingin subdomain admin khusus (K11 diperbarui). Rencana: `admin.keluhkampus.my.id` (subdomain cPanel diarahkan ke
  aplikasi Node yang sama), `src/proxy.ts` memetakan host admin ke halaman `/superadmin/*`, hanya role SUPER_ADMIN.
  Isi awal: dashboard analitik (Tahap 4), daftar akun, dan pintasan ke admin Tugas. Dikerjakan setelah Tahap 1.

## 19. Tahap 1 + panel super admin (2026-11-11)

- Tanpa mengubah enum DB: `ADMIN` = admin Tugas/pengajar; **super admin** = role ADMIN **dan** ID akun ada di env
  `SUPER_ADMIN_USER_IDS` (pisahkan koma). Selama env kosong, sementara dicocokkan dengan `SUPER_ADMIN_EMAILS`
  (bawaan hensellbagas@gmail.com). Helper `isSuperAdmin`/`requireSuperAdmin` di `src/lib/server/auth.ts`.
  Pemilik perlu menambah env `SUPER_ADMIN_USER_IDS` = ID akun (tampil di panel) di cPanel → Setup Node.js App.
- Hanya super admin: `/api/admin/users` (reset sandi, ubah role), `/api/admin/db-health`, `/api/admin/ai-check`,
  `/api/tugas/admin/insights`, daftar waitlist, cache referensi. Akun super admin tidak bisa direset/diturunkan dari panel.
  Admin Tugas lain (role ADMIN) tetap bisa mengelola course seperti biasa.
- Log audit: tabel `admin_audit_logs` (reset sandi, ubah role). SQL manual `database-hotfix-2026-11-11-admin-audit.sql`.
- Panel `/superadmin` (Tahap 4 ringkas): pengguna, online, aktif, login, pendaftaran 14 hari, kunjungan & per fitur,
  pemakaian AI per model/operasi/pengguna, feedback 👍/👎 + komentar, log audit, pintasan ke admin Tugas/daftar akun.
  Tautan "Panel super admin" di menu akun (hanya super admin). Non-super admin mendapat 404.
- Subdomain `admin.keluhkampus.my.id`: `src/proxy.ts` memetakan "/" di host `admin.*` ke `/superadmin` (wajib login);
  origin admin diizinkan di `csrf-origin.ts` (atau env `ADMIN_ORIGIN`). Sesi login di subdomain terpisah dari domain utama.
  Langkah cPanel: buat subdomain `admin`, salin blok `Passenger...` dari `.htaccess` domain utama ke `.htaccess`
  document root subdomain, aktifkan SSL (AutoSSL). Sampai itu selesai, panel bisa dibuka di `/superadmin`.

## 20. Perbaikan: "maksimal 50 sumber" terbaca sebagai syarat minimal (2026-11-11)

- Kasus: pengguna menulis "50 aja maksimal nya". Agen menyimpan `brief.minSources = 50`. Setelah 47 sumber tercentang,
  tombol "Setujui & eksekusi" ditolak ("syarat minimal 50"), walaupun pengguna sudah menegaskan kurang sedikit tidak apa-apa
  dan agen menjawab "aman". Penyebab: (1) field `minSources` di tool `updateBrief` tanpa penjelasan, tidak ada field
  maksimal; (2) `mergeBrief` tidak bisa menghapus `minSources` (nilai 0 diabaikan); (3) agen hanya menjawab tanpa
  memperbarui brief; (4) tombol UI tidak punya pilihan tetap lanjut, dan pesan error berisi nama tool internal.
- Perbaikan (`src/lib/server/laporan/assistant.ts`, `src/app/dashboard/page.tsx`, route `execute`):
  field baru `brief.maxSources` (batas atas, tidak memblokir); `minSources: 0` menghapus syarat; deskripsi tool dan prompt
  membedakan "minimal N" vs "maksimal/sekitar N" dan mewajibkan `updateBrief` saat pengguna melonggarkan syarat; state
  prompt menampilkan syarat min/maks; tombol eksekusi yang ditolak karena kurang sumber kini menampilkan pesan yang jelas
  dan tombol "Tetap tulis dengan N sumber" (memakai `ignoreMinSources` yang sudah ada di server). Tes di
  `scripts/report-chat.test.ts`.
- Sesi lama yang sudah tersimpan `minSources = 50`: pengguna cukup klik "Setujui & eksekusi" lalu "Tetap tulis dengan
  47 sumber", atau bilang ke agen bahwa 50 itu maksimal (agen akan menghapus syarat minimal).

## 21. Batas biaya AI dalam rupiah dari panel super admin (2026-11-11, SELESAI DIKERJAKAN)

- Permintaan pemilik: batas global dan per pengguna diatur dari dashboard admin, satuannya **nominal saldo rupiah**,
  bukan token. Contoh: saldo Mindaku diisi Rp100.000, batas dipasang Rp50.000 (= kredit 50 USD, kurs 1 USD = Rp1.000).
  Hitungan token input/output diserahkan ke sistem.
- Kondisi sekarang: rem global hanya lewat env (`AI_DAILY_UNITS_GLOBAL`, satuan "unit" perkiraan), batas per pengguna lewat
  env `AI_USER_LIMITS_ENABLED`. Belum bisa diubah dari panel. Token aktual per panggilan sudah tercatat di `ai_usage`
  (Tahap 3), jadi biaya rupiah bisa dihitung dari data itu.
- Usulan teknis (gabungan Tahap 2 + Tahap 5): tabel `settings` (kurs Rp/USD, batas global Rp, batas per pengguna Rp,
  saklar on/off) + tabel harga per model (USD per 1 juta token input/output, bisa diedit di panel; bawaan claude-sonnet-5
  2/10, model lain diisi pemilik dari daftar harga Mindaku). Sebelum panggilan AI: cadangan perkiraan; sesudah: koreksi
  dengan token aktual dari `ai_usage`. Panel menampilkan "terpakai Rp X dari Rp Y" global dan per pengguna. Super admin
  dikecualikan. Rem byte/unit lama tetap sebagai pengaman cadangan.
- Perkiraan biaya satu skripsi lengkap ±100 halaman (±30.000 kata), claude-sonnet-5 harga 2/10 USD per 1 juta token,
  dihitung dari kode (bukan data nyata): tahap chat (rencana, cari sumber, matriks) ±0,3-0,6 juta token input; penulisan
  ±12-15 bagian × ±18 ribu token input dan ±7 ribu output; audit bab + audit akhir + perbaikan ±0,1-0,3 juta input.
  Total ±0,8-1,3 juta input + ±0,15-0,25 juta output ≈ 3,5-5 USD ≈ **Rp3.500-5.000**; dengan revisi, percobaan ulang,
  gambar, dan diagram **±Rp5.000-10.000**. Perlu dicocokkan dengan data `ai_usage` dari skripsi nyata di panel.
- Jawaban pemilik: periode bisa diatur **harian, mingguan, dan bulanan**; pemilik meminta fitur ini dikerjakan lebih dulu.
- **Dikerjakan 2026-11-11:**
  - Tabel `app_settings` (kunci `ai_cost`, isi JSON): migrasi `20261111120000_app_settings` + SQL manual
    `database-hotfix-2026-11-11-app-settings.sql` (wajib dijalankan di phpPgAdmin; `db-health` ikut mengecek).
  - `src/lib/server/ai-cost.ts`: pengaturan (saklar, kurs Rp/USD bawaan 1.000, batas global dan per pengguna untuk
    harian/mingguan/bulanan, kosong = tanpa batas, harga model USD per 1 juta token input/output, harga bawaan untuk model
    yang belum diisi = 2/10, harga gambar bawaan 0,05 USD). Periode WIB: hari, minggu mulai Senin, bulan mulai tanggal 1.
    Biaya = token di `ai_usage` (semua baris, termasuk yang gagal, agar aman) x harga x kurs.
  - Pengecekan di `budgetedAiFetch` (`src/lib/ai/client.ts`) sebelum tiap panggilan provider: terpakai + perkiraan panggilan
    ini (input perkiraan + max_tokens) > batas → ditolak dengan pesan jelas ("Batas pemakaian AI akun Anda untuk hari ini
    sudah tercapai. Coba lagi besok." / versi global). Super admin dikecualikan dari batas per pengguna; batas global
    berlaku untuk semua. Cache: pengaturan 30 dtk, pemakaian 10 dtk, jadi proses paralel bisa sedikit melewati batas.
    Bila DB/`ai_usage` bermasalah, pengecekan dilewati (rem harian lama di `ai-budget.ts` tetap aktif).
  - Panel `/superadmin` seksi "Batas biaya AI (rupiah)" (`src/components/superadmin/AiCostPanel.tsx`): kartu terpakai
    hari/minggu/bulan ini vs batas global, form batas + kurs + harga model (daftar model diambil dari pemakaian 30 hari),
    tabel pengguna dengan biaya terbesar bulan ini. API `GET/PUT /api/admin/ai-cost` (super admin saja, tercatat di log audit
    `set-ai-cost`). Input rupiah menerima "50.000".
  - Tes `scripts/ai-cost.test.ts`; seluruh 335 tes lulus, typecheck bersih. Belum dicek di browser (butuh login + DB).
- Langkah pemilik setelah deploy: (1) jalankan `database-hotfix-2026-11-11-app-settings.sql` (dan SQL analytics
  2026-11-10 bila belum); (2) buka `/superadmin`, isi harga model sesuai Mindaku, isi batas, centang "Batas biaya aktif",
  simpan.

## 22. Mode maintenance, gambar Presentasi otomatis di server, dashboard analitik lengkap (2026-11-11)

Permintaan pemilik: kerjakan mode maintenance, poin G (gambar AI Presentasi otomatis), dan dashboard analitik, lalu push.

- **Mode maintenance** (`src/lib/server/maintenance.ts`, kunci `app_settings` "maintenance", butuh SQL
  `database-hotfix-2026-11-11-app-settings.sql`):
  - Saklar + pesan + perkiraan selesai di `/superadmin` (`MaintenancePanel`, API `GET/PUT /api/admin/maintenance`, log audit
    `maintenance-on/off`). Berlaku dalam ±10 detik (cache per proses).
  - `src/proxy.ts`: matcher diperluas ke semua halaman tanpa ekstensi file; saat aktif, halaman di-rewrite ke `/maintenance`
    (503), API → JSON 503 `{maintenance: true}` dengan pesan jelas. Terbuka untuk semua: `/maintenance`, `/login`,
    `/api/auth/*`. Super admin (cek ID akun dari JWT ke DB, cache 60 dtk) tetap bisa memakai seluruh situs. Cron tick ikut 503.
  - Lapis kedua: `requireAdmin` menolak admin non-super saat maintenance (route unggah besar yang tidak lewat proxy).
  - Proses latar dijeda, bukan digagalkan (K8): agent run (`engine.ts`) melepas run ke `queued` sebelum langkah berikutnya,
    job laporan (`report-jobs.ts`) tidak memulai langkah baru, job gambar tetap antre. Langkah yang sedang berjalan selesai
    dulu. Semua berlanjut otomatis setelah dimatikan (polling klien/cron). Milik super admin tidak dijeda.
  - Tanpa DB/tabel → dianggap mati (situs tidak pernah tertutup karena error).
- **Poin G, gambar AI Presentasi terpasang otomatis**: saat job gambar usulan rencana selesai, `image-jobs.ts` memanggil
  `placeFinishedPlanImage` (`presentasi/repository.ts`) yang memasang gambar ke slidenya bila slide masih kosong dan tidak
  dikunci, langsung di server (editor tidak perlu terbuka, tidak terganggu AI yang sedang berjalan). Deck diubah tanpa
  menaikkan revisi agar editor yang punya perubahan belum disimpan tidak kena konflik. Editor (`PresentationWorkspace`)
  memantau job di semua tampilan: tanpa perubahan lokal → muat ulang hasil server; ada perubahan → gambar ikut dipasang
  di editor. Pemasangan otomatis lama di panel Rencana dihapus (tombol "Pasang ke slide" manual tetap ada).
- **Dashboard analitik lengkap** (`src/lib/server/superadmin-analytics.ts`, UI `src/components/superadmin/ui.tsx`):
  - `/superadmin`: ringkasan hari ini (termasuk biaya AI), daftar yang sedang online (tautan ke detail), tren 30 hari
    (akun aktif, pengunjung unik, halaman, pendaftaran, panggilan AI, biaya AI per hari), retensi (akun aktif di ≥2 hari
    berbeda), akun aktif 7/30 hari, rata-rata aktif harian. "Aktif" = membuka halaman atau memakai AI hari itu.
  - `/superadmin/pengguna`: cari email/nama, urut terakhir aktif/terbaru/AI terbanyak/biaya bulan ini; kolom login,
    halaman, panggilan AI (30 hari), jumlah laporan & presentasi, biaya bulan ini.
  - `/superadmin/pengguna/[id]`: ringkasan, grafik harian (halaman, AI, biaya), fitur yang dipakai, operasi AI + biaya,
    daftar laporan & job, presentasi (judul saja, tanpa isi percakapan, sesuai K4), login terakhir, feedback, gambar AI.
    Membuka detail tercatat di log audit (`view-user`).
- Tes: `scripts/maintenance.test.ts` (termasuk simulasi proxy saat maintenance aktif); seluruh 342 tes lulus, typecheck
  bersih. Dicek di dev server lokal: `/`, `/fitur`, `/login`, `/maintenance` normal, `/dashboard` & `/superadmin` tetap
  minta login. Panel super admin belum dicek di browser (butuh login + DB).
- Langkah pemilik: pastikan `database-hotfix-2026-11-11-app-settings.sql` sudah dijalankan (dipakai maintenance & batas biaya).

## 23. Audit UI/UX responsif semua halaman (permintaan 2026-11-11, RENCANA KERJA)

Permintaan pemilik: fokus UI/UX, terutama responsif di semua perangkat dan kenyamanan (ukuran teks, tombol, posisi).
Dicek berurutan: pengguna dulu, lalu dosen (admin Tugas), lalu super admin.

Ukuran layar uji: 360 (Android kecil), 390/414 (iPhone), 768 (tablet tegak), 1024 (tablet mendatar/laptop kecil),
1280 dan 1440 (desktop). Daftar cek tiap halaman: tidak ada geser samping; teks isi ≥14px dan input ≥16px (cegah zoom
iOS); tombol/area sentuh ≥44px; elemen menempel (navbar, input chat, tombol "Cara pakai?") tidak menutupi isi atau
keyboard HP; modal dan panel muat di layar; tabel bisa digeser sendiri; teks panjang (judul, email, URL) terpotong rapi.

Urutan (centang saat selesai):
- Fase A, pengguna:
  0. ✅ Komponen global: Navbar + menu HP, menu akun, footer, tombol "Cara pakai?" dan panduan, modal login, feedback 👍/👎.
  1. ✅ Beranda `/`
  2. ✅ Login/daftar `/login`
  3. ✅ Laporan `/dashboard` (riwayat kiri, chat, panel kanan Rencana/Sumber/Bahan/Gambar/Draft, progres job)
  4. ✅ Presentasi `/presentasi` (daftar, chat + rencana, editor slide, tayang)
  5. ✅ Tugas mahasiswa: `/tugas`, `/tugas/[token]`, `/tugas/[token]/[tugasId]` (pengumpulan)
  6. Studio `/studio`
  7. ✅ Diagram `/uml-builder`
  8. Editor Dokumen `/template-generator` → `/editor`
  9. Olah Data `/data-synthesizer`
  10. Alat Bantu AI `/ai-tools`
  11. Rapikan Format `/fix-format`
  12. PDF, Word & Gambar `/tools`
  13. Pantau Progres `/tracker`
  14. ✅ Halaman publik fitur `/fitur`, `/fitur/laporan-ai`, `/fitur/ppt-ai`; `/maintenance`; halaman 404
  15. `/research/new` (tidak ada di menu; cek apakah masih dipakai)
- Fase B, dosen/admin Tugas: `/tugas/admin694` (daftar course), `/tugas/admin694/users`, `/tugas/admin694/insights`,
  `/tugas/[token]/admin` (kelola course), `.../admin/mahasiswas`, `.../admin/tugas/new`, `.../admin/tugas/[id]/edit`,
  `.../admin/tugas/[id]/submissions`, `.../admin/insights`, `.../admin/assistant`.
- Fase C, super admin: `/superadmin`, `/superadmin/pengguna`, `/superadmin/pengguna/[id]`.

Database lokal untuk uji (disetujui pemilik 2026-11-11, terpasang): PostgreSQL 17 portable (tanpa installer) di
`C:/Users/bagas/pgsql-local` (folder `pgsql/` + `data/`), port **5433**, database `keluhkampus_dev`, tidak menyentuh produksi.
- `.env.local` (tidak di-commit) berisi `DATABASE_URL`/`DIRECT_URL` ke database itu dan `AUTH_ORIGIN="http://localhost:3000"`
  (dev server berjalan dengan `--hostname 0.0.0.0`, tanpa ini login ditolak cek CSRF).
- `node scripts/local-db.mjs start|stop|reset` (reset = migrasi + `scripts/dev-seed.ts`). Seed menolak berjalan bila
  DATABASE_URL bukan localhost.
- Akun contoh (sandi `devpass123`): `hensellbagas@gmail.com` (super admin), `dosen@contoh.test` (admin Tugas),
  `mahasiswa@contoh.test` (pengguna dengan 9 laporan termasuk percakapan panjang & draft, 3 presentasi, tugas di course
  `/tugas/kelas-demo`), `user01..24@contoh.test`. Data analitik 30 hari (kunjungan, login, pemakaian AI, feedback) dan
  pengaturan batas biaya ikut terisi.

### 23.1 Hasil nomor 0, komponen global (2026-11-11)

Dicek di 360, 768, 1024, 1280 (dev server + database lokal). Temuan dan perbaikan:
- Tombol "Cara pakai?" melayang di kanan bawah menutupi kotak chat dan tombol kirim di HP (dan teks panel di desktop).
  Sekarang GuidedTour mendaftar ke `src/lib/client/tour-registry.ts`; Navbar menampilkannya di navbar (1024px+, ikon;
  1280px+ dengan label) dan di bagian atas menu HP/tablet. Panduan otomatis kunjungan pertama tetap jalan.
- Menu lengkap desktop baru muncul di 1280px, padahal laptop 1366px dengan skala Windows 125% hanya ±1093px → dulu
  mendapat menu hamburger. Sekarang menu desktop mulai 1024px (teks kecil di 1024-1279, normal di 1280+);
  "by Bazzcreate" hanya di 1536px+ dan di dalam menu HP.
- Menu HP: 11 item satu kolom harus digulir. Sekarang "Fitur utama" (4 item besar) + "Alat lainnya" grid 2 kolom, muat
  tanpa gulir di 360×780; tablet berupa panel lebar 384px di kanan; tinggi memakai `dvh` (aman dengan bar alamat HP).
- Tombol akun di HP hanya ikon sehingga pengunjung baru tidak melihat "Masuk". Sekarang "Masuk" selalu terlihat saat belum
  login; saat login hanya ikon di bawah 1280px (email di 1280px+); saat memuat hanya ikon (nama situs tidak terpotong).
  Tombol akun dan hamburger 44px. Nama situs tidak terpotong di 360px (ukuran teks/jarak menyesuaikan di bawah 380px).
- Tinggi navbar 76-80px melebihi jarak konten 72px (isi teratas sedikit tertutup). Sekarang maksimal 72px.
- Modal login/daftar: input 16px di HP (cegah zoom iPhone), `<form>` (Enter & pengelola sandi), `autocomplete`
  username/current-password/new-password, tombol lihat sandi, tautan "Daftar/Masuk" lebih besar.
- Global (`globals.css`): semua input/select/textarea 16px di layar <640px (aturan tanpa layer, menang atas text-sm
  Tailwind), `text-size-adjust`, `touch-action: manipulation`.
- Feedback 👍/👎: area sentuh lebih besar, kolom komentar memenuhi lebar di HP.
- Catatan: footer hanya ada di beranda (dicek di nomor 1). Tidak ada perubahan perilaku selain tata letak.

### 23.2 Hasil nomor 1, Beranda (2026-11-11)

Teks/isi tidak diubah (sesuai keinginan pemilik), hanya tata letak. Dicek di 360, 768, 1024, 1440.
- Halaman di HP 7.515px → 4.932px. Kartu unggulan pertama dulu mulai di 497px (tombolnya di bawah layar pertama);
  sekarang 356px dan tombol "Buat laporan" terlihat di layar pertama 360×780.
- Judul hero 48px → 40-44px di HP, 60px di tablet, 72px di 1024, 96px di 1280+ (desktop besar tetap seperti semula);
  jarak atas dan bawah hero dirapatkan di HP.
- Studio, Tugas, dan 7 alat bantu di HP tampil sebagai baris ringkas (ikon, judul, deskripsi 2 baris, panah) alih-alih
  kartu ±300px; mulai 768px tetap kartu penuh seperti sebelumnya (`FeatureCardLink compact`).
- "Pertanyaan umum" menjadi daftar buka-tutup (`<details>`), teks tetap ada di HTML untuk mesin pencari; JSON-LD FAQ tetap.
- Area sentuh tautan "Pelajari cara kerja", "Lihat cara kerja", tautan footer, dan tombol "Lihat fitur penyusun laporan"
  diperbesar (≥40px).

### 23.3 Keputusan pemilik 2026-11-11: urutan dikerjakan & hemat token

- Dikerjakan dulu (paling sering dipakai): **2 Login, 14 Halaman publik, 5 Tugas mahasiswa, 3 Laporan, 4 Presentasi,
  7 Diagram** (urutan dari yang kecil/cepat ke yang besar).
- **Ditunda (dicatat saja):** 6 Studio, 8 Editor Dokumen, 9 Olah Data, 10 Alat Bantu AI, 11 Rapikan Format,
  12 PDF/Word/Gambar, 13 Pantau Progres, 15 `/research/new`, seluruh Fase B (dosen) dan Fase C (super admin).
- Cara kerja hemat token (permintaan pemilik): kerjakan di sesi baru (riwayat sesi lama sangat panjang), ukur dengan
  satu skrip DOM per lebar layar (geser samping, input <16px, tombol <40px, elemen terpotong) alih-alih banyak
  screenshot; screenshot hanya kecil (skala 0,5) untuk bukti akhir; baca bagian file yang relevan saja; satu commit + push
  per halaman; tes penuh hanya sebelum push.
- Rencana per halaman menunggu persetujuan pemilik (lihat percakapan 2026-11-11).

### 23.4 Hasil nomor 2, Login `/login` (2026-11-11)

Dicek di 360, 768, 1280 (mode masuk dan daftar), tanpa geser samping. Teks tidak diubah.
- Disamakan dengan modal login: input 16px di HP, `autocomplete` username/current-password/new-password, tombol lihat
  sandi; `<form>` sudah ada sebelumnya.
- Tautan "Beranda" dan tombol "Belum punya akun?/Sudah punya akun?" kini area sentuh 44px; catatan cookie 11px → 12px.
- Tinggi halaman memperhitungkan navbar (dulu `min-h-screen` + jarak 72px membuat halaman selalu bisa digulir);
  jarak dalam kartu 24px di HP (32px mulai 640px).

### 23.5 Hasil nomor 14, halaman publik (2026-11-11)

`/fitur`, `/fitur/laporan-ai`, `/maintenance`, 404. Dicek di 360, 768, 1280, tanpa geser samping. Teks lama tidak diubah.
- Jarak tepi/atas halaman lebih rapat di HP (16px/32px), judul 30px di HP (36px tablet, 48px desktop seperti semula).
- `/fitur`: tautan "Cara kerja"/"Buka aplikasi" area sentuh 44px; seluruh kartu "Alat lain" kini bisa diketuk.
- `/fitur/[slug]`: dua tombol ajakan selebar layar di HP; tautan breadcrumb dan "Fitur lain" lebih tinggi (36px).
- `/maintenance`: tombol 44px, jarak kartu menyesuaikan HP.
- Baru: `src/app/not-found.tsx` (dulu memakai 404 bawaan Next.js berbahasa Inggris): "Halaman tidak ditemukan", tombol
  "Kembali ke beranda" dan "Lihat semua fitur", `noindex`.

### 23.6 Hasil nomor 5, Tugas mahasiswa (2026-11-11)

`/tugas`, `/tugas/KELAS-DEMO`, `/tugas/KELAS-DEMO/[tugasId]`. Dicek di 360, 768, 1280, tanpa geser samping. Teks tidak diubah.
- Jarak atas 96px di bawah navbar (ruang kosong besar di HP) → 24px HP / 48px desktop; tinggi halaman memperhitungkan navbar.
- Kartu mata kuliah/tugas/materi: jarak dalam 32px → 20px di HP (komponen `Card` global tidak diubah).
- Kartu tugas: judul panjang tidak lagi terpotong "…" di HP (maks. 2 baris); tombol "Lihat & kumpulkan" selebar kartu
  di HP dan 44px di HP/tablet.
- Form kumpul: label terhubung ke input (ketuk label memfokuskan isian), tombol "Kumpulkan" selebar form di HP, tombol
  hapus file 24px → 40px, "Ganti file"/"Pakai file lama lagi" 40px.
- Tautan kembali ("Ganti mata kuliah", nama mata kuliah) 44px dan nama panjang terpotong rapi; tombol unduh lampiran 40px.
- Isian token: huruf besar otomatis di keyboard HP, tanpa koreksi ejaan.
- Data contoh: token course `kelas-demo` diganti `KELAS-DEMO` di `scripts/dev-seed.ts` (aplikasi selalu mencari token huruf
  besar, jadi course contoh dulu tidak bisa dibuka).
- Catatan: eslint `react-hooks` melaporkan 4 error lama di `src/app/tugas/page.tsx` dan `SubmissionForm.tsx` (setState di
  effect, `Date.now` saat render); bukan dari perubahan ini, belum diperbaiki.

### 23.7 Hasil nomor 3, Laporan `/dashboard` (2026-11-12)

Dicek di 360, 390, 768, 1024, 1440 dengan sesi berisi draft dan 8 sumber. Teks tidak diubah.
- Bug utama: halaman memakai `h-[100dvh]` + jarak atas 64/72px padahal layout sudah memberi jarak 72px untuk navbar.
  Akibatnya ada ruang kosong di bawah navbar dan **kotak chat + tombol kirim terdorong 72px ke bawah layar** (halaman bisa
  digulir). Sekarang tinggi `calc(100dvh - 72px)`, kotak chat selalu terlihat di bawah.
- 1024-1279px: daftar sesi (300px) + panel kanan (460px) membuat area chat hanya 264px, judul hilang dan deretan tombol tab
  menimpa panel. Sekarang di lebar itu daftar sesi dan panel saling menutup otomatis; panel 420px (1024), 460px (1280),
  520px (1536+); deretan tab di judul disembunyikan saat panel terbuka (panel punya tab sendiri); label tab hanya ikon +
  jumlah di bawah 1280px.
- Deretan tombol di atas kotak chat (Tulis ulang, Revisi, Kirim DOCX, Lampirkan, Model teliti) dulu 3 baris di HP; sekarang
  satu baris yang bisa digeser, tombol 40px.
- Tab panel di lembar bawah HP (Rencana/Sumber/Bahan/Gambar/Draft) dulu melebar keluar layar 360px; sekarang bisa digeser.
- Area sentuh: chip Sesi/tab 44px, tombol kirim 40px, tutup lembar 44px, hapus sesi/bahan 40px, filter sumber 36px,
  "Pilih semua/Hapus pilihan/Unduh ZIP" 36px, kotak centang sumber 20px, tombol & tautan cek jurnal (`JournalCheck`) 36px.
- Brief di tab Rencana: kolom label lebih sempit di HP dan teks panjang turun baris; tabel matriks tetap bisa digeser.
- Catatan: tombol 👍/👎 (komponen global) masih 32px; eslint melaporkan 7 error lama di `dashboard/page.tsx` (bukan dari
  perubahan ini).

### 23.8 Hasil nomor 4, Presentasi `/presentasi` (2026-11-12)

Daftar, Chat AI + rencana, Edit slide, Tayangkan. Dicek di 360, 390, 768, 1024, 1440. Teks tidak diubah.
- Daftar (HP): ikon, jarak, dan kotak "Buat presentasi" diringkas; kotak itu kini utuh di layar pertama 360×780
  (dulu terpotong di bawah).
- Bilah atas editor di HP dulu 4 baris (159px) dan "Unduh PPTX" pecah 2 baris. Sekarang 2 baris (115px): "Semua
  presentasi" + judul, lalu Chat AI/Edit slide + tombol Tayangkan/Simpan/Unduh PPTX berupa ikon 44px (label tetap ada
  untuk pembaca layar, tampil lagi mulai 640px).
- Chat AI di HP: tinggi kolom chat disesuaikan sehingga kotak pesan + tombol kirim terlihat di layar pertama (dulu tepat
  di tepi bawah/terpotong); tombol saran pembuka satu baris yang bisa digeser; tombol kirim 40px.
- Edit slide di HP: isian teks 12px → 16px (cegah zoom iPhone; aturan global kalah oleh CSS modul); tombol alat cepat,
  tab Edit/Tampilan/Versi, ringkasan "Isi dan pengaturan tambahan" 44px; teks petunjuk 10px → 12px.
- Layar sentuh (HP/tablet, `pointer: coarse`): titik ubah ukuran objek 12px → 22px, tombol bilah atas 44px.
- Mode tayang: tombol 44px, teks bilah atas 12px.
- Catatan: kotak pilih objek di kanvas tetap kecil di HP (skala slide 320px); edit penuh lebih nyaman di tablet/laptop.

### 23.9 Hasil nomor 7, Diagram `/uml-builder` (2026-11-12)

Dicek di 360, 768, 1024 (mode atas-bawah dan Panel Samping), 1440, plus modal Asisten AI di 360. Teks lama tidak diubah.
- HP (<768px): catatan baru di bawah judul "Di HP, diagram bisa dilihat, diedit ringan, dan diunduh. Untuk mengedit penuh,
  gunakan laptop atau tablet. Lihat kanvas" (tautan langsung ke kanvas). Tombol "Panel Samping" disembunyikan di HP.
- Toolbar HP: tombol Simpan/Ekspor/Rapikan/Kosongkan/Hubungkan jadi grid 2 kolom (dulu deretan acak 3-4 baris), garis
  pemisah disembunyikan; tombol 40px di HP/tablet/layar sentuh (desktop tetap); zoom +/− kanvas 40px.
- Isian (select, label elemen, kebutuhan diagram di modal AI) 14px → 16px di HP (CSS modul dan inline style mengalahkan
  aturan global); select/input 44px.
- Kanvas di HP: diagram dibuat mulai x≈500 sehingga dulu tidak terlihat di layar 360px; sekarang saat diagram pertama kali
  berisi, tampilan otomatis digeser ke tengah diagram (sekali, `DiagramCanvas`, hanya bila lebar kanvas <700px).
- Tombol AI melayang 64px + label menutupi isi di HP: sekarang 56px tanpa label di HP (label jadi `aria-label`), jarak bawah
  halaman ditambah agar konten terakhir tidak tertutup. Tombol itu juga dulu tampil di atas modal Asisten AI dan menutupi
  tombol "Generate"; sekarang disembunyikan saat modal terbuka. Tombol tutup modal/petunjuk diperbesar.
- Mode Panel Samping (1024px+): tinggi memperhitungkan navbar (dulu 100vh sehingga halaman tergulir 72px dan bawah kanvas
  terpotong).
- Catatan: kanvas memakai `touch-action: none` (geser/cubit untuk pan/zoom), jadi di HP halaman digulir dari luar kanvas;
  eslint 3 error lama di `uml-builder/page.tsx` (bukan dari perubahan ini).

### 23.10 Tindak lanjut catatan audit (permintaan pemilik 2026-11-12)

- Tombol 👍/👎 (`FeedbackButtons`, dipakai Laporan & Presentasi): 32px → 40px.
- Edit slide di HP/layar sentuh: objek kini juga bisa dipilih dari deretan tombol di bawah kanvas (Label, Judul, Teks 1, ...);
  area ketuk objek di kanvas diperluas di layar sentuh (Label 7px → 23px); ketukan untuk memilih tidak lagi ikut menggeser
  objek (geser baru dimulai setelah jari berpindah 8px).

## 24. Presentasi: desain ala template Canva, font unik, animasi, latar AI (permintaan 2026-11-12, RANCANGAN)

Keluhan pemilik (screenshot deck "SakuRapi" di produksi + contoh Canva): tampilan masih khas PPT buatan GPT/Claude.
Contoh yang ditandai pemilik:
- Label kecil di atas judul ("LAPORAN FINAL", "ALUR SISTEM"), nama merek kecil di pojok kiri atas.
- Baris info "Disusun oleh | NIM | Waktu" dengan garis tegak pemisah.
- Panah chevron berderet untuk alur, dan **bug**: bila poin tidak berformat "Label: isi", panah berisi "Tahap 2/Tahap 3"
  dan teks jatuh di bawah panah (`design.ts` layout `process`, fallback `Tahap ${i + 1}`).
- Penomoran "01 / 15" di pojok, bentuk geometris polos; font hanya font sistem (Arial, Impact, Georgia, dll.).
- Animasi yang diminta belum terasa: yang ada hanya transisi slide fade/push dan judul muncul (`SLIDE_MOTIONS`),
  dan AI tidak menanyakan animasi ke pengguna.

Contoh yang disukai pemilik (Canva): EAG3Gea7O7M, EAHSKPH3cio, EAGIqWYwzXg, EAGwfKloeDk, EAGJNtARgls, EAFvJsVqL_s,
EAHGf4Z-788, EAHKp7vMtFo, EAHBKh1RTlM (+ screenshot: "Presentasi Kelompok" tekstur denim/kotak-kotak dengan kancing dan
jahitan, "Tugas Presentasi" doodle awan + pesawat kertas + garis putus-putus, bingkai bunga tulip + pita, kertas kotak
dengan stiker, "Seminar Proposal" bersih dengan bingkai garis). Catatan: halaman Canva menolak akses otomatis (403), jadi
acuan visual hanya dari screenshot; pemilik bisa mengirim screenshot halaman isi (bukan hanya sampul) bila ada.
Ciri yang membuat contoh itu terasa "didesain manusia": **latar bertekstur/bergambar** (kain, kertas, cat air, foto),
**dekorasi ilustratif** (stiker, kancing, selotip, bunga, doodle, coretan tangan), **tipografi berkarakter** (display tebal,
tulisan tangan sebagai aksen), komposisi tidak simetris, dan **animasi elemen** saat tayang.

### Rancangan (menunggu persetujuan pemilik)

**Fase 1, tampilan baru tanpa biaya AI tambahan**
1. Buang pola khas AI dari renderer: label kecil di atas judul hanya bila memang bermakna (bawaan mati), merek kecil di
   pojok, baris info bergaris tegak, chevron berderet, penghitung "01 / 15", kartu bernomor seragam. Perbaiki bug "Tahap n".
2. Gaya visual baru ala Canva (±8 keluarga), masing-masing punya latar, dekorasi, pasangan font, dan komposisi sendiri:
   Kertas & scrapbook (tekstur kertas, selotip, sobekan, stiker), Kain & jahitan (denim/kotak-kotak, garis jahit, kancing),
   Doodle kelas (awan, pesawat kertas, garis putus-putus, coretan), Bunga & pita lembut, Editorial majalah (judul raksasa,
   foto penuh), Neo-brutal (blok warna, garis hitam tebal, bayangan keras), Retro (gelombang, matahari), Gelap neon.
   Dekorasi digambar sebagai vektor (tetap tajam, ikut ke PPTX sebagai bentuk/gambar), posisinya diacak dari seed deck.
3. Komposisi isi baru per gaya: alur sebagai jalur/tangga/kartu foto (bukan chevron), sampul dengan nama penyusun yang
   menyatu dengan desain, kutipan, angka besar, perbandingan, galeri.
4. Font unik dari Google Fonts (lisensi OFL, disimpan di server sendiri): mis. Fraunces, DM Serif Display, Bricolage
   Grotesque, Syne, Unbounded, Archivo Black, Bebas Neue, Lilita One, Shrikhand, Fredoka, Baloo 2, Space Grotesk, Playfair
   Display, serta tulisan tangan untuk aksen (Caveat, Patrick Hand, Gloria Hallelujah). Dipakai di pratinjau web dan
   **ditanam ke file PPTX** agar tampil sama di PowerPoint tanpa memasang font (didukung PowerPoint 2019/365; versi lama
   memakai font pengganti; perlu uji di PowerPoint asli).
5. Warna utama tetap bisa diganti pengguna di tab Tampilan; dekorasi dan latar mengikuti palet.

**Fase 2, animasi ala Canva**
1. Preset animasi per deck: Tanpa, Halus (muncul memudar bertahap), Dinamis (naik/geser bertahap, transisi dorong),
   Ceria (pop/memantul pada stiker dan judul), Ketik (judul muncul per kata). Animasi per elemen dengan jeda bertahap
   (judul → gambar → poin satu per satu → dekorasi), bukan hanya transisi slide.
2. Sama di pratinjau web (mode Tayangkan) dan di PPTX (efek masuk PowerPoint: fade, fly in, zoom, wipe, float; transisi
   fade/push/morph untuk elemen yang sama di slide berurutan).
3. AI **menanyakan** ke pengguna sebelum menyusun: "Mau ditambah animasi? Tanpa / Halus / Dinamis / Ceria"; bisa diubah per
   deck atau per slide di tab Tampilan.

**Fase 3, latar dan elemen dibuat AI khusus per presentasi**
1. Setelah pengguna memilih template, AI bertanya lebih detail: suasana (formal/ceria/elegan/futuristik), gaya gambar
   (foto, ilustrasi datar, cat air, 3D, kolase kertas), objek yang ingin muncul, dan animasi.
2. Dari jawaban itu AI menyusun arahan seni lalu membuat: 2 latar penuh (sampul dan isi; latar isi dibuat lembut dengan
   ruang kosong agar teks terbaca), 3–5 elemen terpisah berlatar transparan (stiker/ilustrasi), dan gambar utama yang sudah
   ada. Latar dipasang sebagai gambar latar slide (teks tetap bisa diedit di PPTX). Bila warna utama diganti jauh, ditawarkan
   membuat ulang latar.
3. Dibuat di server lewat antrean gambar yang sudah ada (gpt-image-2, ±2 menit per gambar, paralel); slide tampil dulu
   dengan latar vektor Fase 1, latar AI menyusul otomatis.

### Analisis screenshot Canva dari pemilik (2026-11-12, kiriman 1 dari beberapa)

1. **"Analisis Laporan Keuangan", navy + oranye (DYSA Studio).** Judul dua warna (baris putih + baris oranye, sans
   sangat tebal), foto gedung penuh di kanan dipotong segitiga diagonal oranye, grid titik 4×4 kecil, foto bersudut
   membulat, blok oranye bentuk "daun" (satu sudut membulat besar), kartu putih dengan lingkaran panah di sudut, panel
   oranye besar berisi sub-poin, foto dalam bingkai berlekuk dengan garis luar oranye bergeser. Kesan: korporat modern.
2. **"Seminar Proposal Minimalis Biru Putih" (Tim Kuning Jeruk).** Pita biru muda horizontal, serif kapital berjarak
   lebar, bingkai garis navy tipis dengan **garis penghubung berujung bulatan**, kapsul navy untuk nama/NIM/prodi, tab
   navy setengah keluar di tepi kiri-kanan, footer kecil "SEMINAR PROPOSAL | 04", nomor "01." serif, kotak judul navy,
   foto meja + kotak aksen. Ada animasi (tombol jeda di pratinjau).
3. **"Seminar Usulan Penelitian", biru tua putih (Noansa Studio).** Latar abu terang dengan foto gedung pudar,
   **garis kontur bergelombang** biru di kanan, garis horizontal tipis atas-bawah, kapsul merek di kanan atas, kapsul
   gradien biru di kiri bawah, judul navy tebal + subjudul kapital kecil, foto bersudut membulat, kartu dengan **tab judul
   kapsul yang menumpang** di atas kartu, kartu gradien biru berisi ikon dalam kotak putih, grafik garis asli.
4. **"Aesthetic Scrapbook Biru Putih" (Tropical Peach).** Tekstur **denim**, pola **gingham** cat air, noda tinta
   cat air, **kancing**, **bintang halftone**, bingkai **jahitan putus-putus**, potongan denim bertepi zig-zag, label judul
   bentuk **perangko bergerigi**, stiker panah melengkung, font tebal membulat dengan garis tepi putih.
5. **"Tugas Presentasi Tema Laut Cat Air" (fairuzhayinah).** Latar **cat air** biru, ilustrasi ikan, ubur-ubur, bintang
   laut, kerang, coretan krayon, judul **tulisan tangan** putih, kartu isi putih bertepi cat air.

Kiriman 3 (2026-11-12): "Group Project" krem dengan monster lucu warna-warni dan judul bergaris tepi tebal; daftar
template sidang/seminar (judul biru tebal + titik oranye, serif krem, hijau tua dengan pita krem, "Tugas Sejarah" peta tua
dengan benda vintage); "Tugas Kelompok" biru kertas kusut sobek, pita, angsa potongan, perangko, kertas koran.

Kiriman 2:
6. **"Kertas Tua Vintage Biru Putih" (Femoza Studio).** Latar kolase **kertas biru sobek**, kartu **kertas bergaris kotak**
   dengan cincin spiral dan klip kertas berbentuk balon bicara, foto potongan (bola dunia, jam saku, patung), **kilau
   bintang 4 sudut** emas, serif tebal berkarakter; slide isi: kartu putih bertekstur dengan **tepi perangko**, ornamen
   ulir, ikon grafik, isi serif.
7. **"Tugas Kelompok Geometris Biru" (Fontherapy Studio).** Latar abu terang, **persegi membulat besar diputar 45°**
   di sudut (navy, biru baja, krem), garis luar tipis yang mengikuti bentuk, lingkaran krem, grid titik, ">>>", arsiran
   miring; judul tengah dua warna + garis pemisah dengan tiga titik; kartu bergaris dengan **ikon dalam lingkaran di
   tepi atas**, grafik donat dan garis. Kesan rapi dan aman untuk kuliah.
8. **"Strategi Digital Marketing UMKM", navy + kuning (Dusk Studio).** Foto dipisah **lengkung gelombang** kuning,
   judul tiga baris dengan baris tengah kuning, kapsul alamat situs, setengah lingkaran dan titik, deret titik kecil,
   kartu bergaris dengan **angka besar kuning 01/02/03**, pita kuning di bawah, tab kuning di tepi, ikon garis, **foto
   dalam cincin kuning**. (Penomoran tetap boleh bila jadi elemen desain, bukan kotak kecil seragam.)
9. **"Kliping Merah Muda Putih" (Tim Kuning Jeruk).** **Kertas merah muda kusut dan sobek**, tekstur glitter, potongan
   koran, kertas kotak, kupu-kupu, kilau, **judul huruf tempel** (tiap huruf di lingkaran/kotak), bingkai foto **bentuk
   bunga** bertepi sobek, label nama dari **potongan kertas**, angka bulat dihubungkan garis + kartu label, benda potongan
   (buku, jam pasir, kalkulator), selotip.
10. **"Teknik Informatika Robotika Ungu Biru" (DYSA Studio).** Latar **ilustrasi 3D** ungu neon (tangan robot keluar
   dari laptop, kristal, planet, siluet kota bercahaya), judul tebal miring melengkung, foto lingkaran, beranimasi.
11. Sekilas dari daftar Canva: "Sidang Skripsi" krem minimalis serif, piksel lucu (stroberi, awan), proposal hitam-krem
   dengan garis-garis, kartu foto di atas latar gedung.

Pola yang dipakai ulang di semua contoh (bahan renderer baru):
- Judul selalu jadi pusat: sangat besar, dua warna atau tulisan tangan; **tidak ada label kecil di atas judul**.
- Satu "bahasa bentuk" konsisten per deck (daun/sudut membulat, garis berujung bulatan, kontur, perangko, cat air),
  diulang di semua slide dengan variasi posisi; slide isi memakai kerangka yang sama dengan sampul.
- Foto/ilustrasi besar ditempatkan di bingkai khas (dipotong diagonal, berlekuk, sudut membulat, tepi cat air).
- Latar bertekstur atau bergambar (foto pudar, kain, cat air, kontur), bukan warna polos + bentuk geometri acak.
- Kartu isi punya ciri (tab kapsul menumpang, lingkaran panah, jahitan, perangko), bukan kotak seragam bernomor.
- Info penyusun dalam kapsul/pita yang menyatu dengan desain, bukan baris berkolom dengan garis tegak.
- Benda potongan (stiker) yang relevan dengan topik tersebar di tepi slide; ini paling cocok dibuat AI per presentasi.
- Dua kelompok besar: **rapi/formal** (geometris, korporat, minimal serif; cocok sidang/seminar) dan **estetik/ceria**
  (scrapbook, kliping, cat air, vintage, 3D; cocok tugas kelas). Pengguna dipersilakan memilih kelompok di awal.

### Pertanyaan untuk pemilik (keputusan K21–K23)
- K21 Font: tanam font ke PPTX (rekomendasi) atau cukup font sistem di PPTX dan font unik hanya di pratinjau/Google Slides?
- K22 Batas gambar AI per presentasi untuk Fase 3: sekarang maks. 3; usulan maks. 8 (2 latar + 3–5 elemen + 1–2 gambar utama).
  Biaya gambar naik sekitar 2–3 kali per deck.
- K23 Animasi bawaan bila pengguna tidak menjawab: Halus (rekomendasi) atau Tanpa.
- Urutan usulan: Fase 1 → Fase 2 → Fase 3, satu commit + push per fase.
- **2026-11-12: pemilik menyetujui ("oke mulai eksekusi pertahap").** Fase 1 dipecah: 1a buang pola khas AI + bug
  "Tahap n", 1b font unik + tanam ke PPTX, 1c gaya visual baru ala Canva. Satu commit + push per tahap.

### 24.1 Hasil Fase 1a (2026-11-13)

`src/lib/presentation/design.ts` (deck dengan `design`; deck lama tanpa `design` tidak berubah). Dicek dengan render
Microsoft PowerPoint asli (PNG per slide) untuk gaya Biru Korporat dan Merah Gelap.
- Label kecil di atas judul dihapus dari semua slide isi. Di sampul, label menjadi baris pembuka judul (huruf judul, 22 pt),
  bukan kapital kecil renggang bergaris/berkotak. Prompt chat: eyebrow dikosongkan kecuali cover dan section.
- Nama institusi kecil di pojok slide isi hanya tampil bila ada logo asli; penghitung "04 / 15" dihapus.
- Sampul: baris "Disusun oleh | NIM | Waktu" bergaris tegak diganti blok warna utama yang menempel di tepi dengan ujung
  membulat, berisi baris "Disusun oleh: ...", "NIM: ..." (seperti template Seminar Proposal).
- Alur (`process`): chevron diganti lingkaran bernomor yang dihubungkan garis + kartu bergaris tepi di bawahnya. Bug
  "Tahap 2/Tahap 3" hilang: tanpa format "Label: isi" kartu berisi teks poin saja.
- Judul slide isi sedikit lebih besar (36 → 38 pt) dan naik ke ruang bekas label.

### 24.2 Hasil Fase 1b: font unik tertanam di PPTX (2026-11-14)

- 23 keluarga Google Fonts (SIL OFL, fsType 0 = boleh ditanam) sebagai TTF statis di `public/fonts/presentasi/` (3,4 MB),
  katalog + 14 pasangan baru di `src/lib/presentation/fonts.ts` (majalah, klasik, formal, modern, bulat, blok, poster,
  vintage, ceria, tulisan, futuristik, nyentrik, retro, kertas; pasangan font sistem lama tetap untuk deck lama).
- `scripts/build-presentation-fonts.ts` membaca TTF lokal dan menulis `font-metrics.ts` (lebar huruf asli, dipakai
  `layout.ts` untuk memecah baris secara tepat) dan `src/components/presentation/fonts.css` (@font-face pratinjau).
  Cara menambah font tertulis di kepala skrip (unduh TTF lewat curl dari Google Fonts CSS API).
- `src/lib/presentation/ttf.ts`: pembaca TTF + pembungkus EOT versi 0x00020002 tanpa kompresi (header dicocokkan dengan
  `.fntdata` buatan PowerPoint sendiri). `export-pptx.ts` menanam font yang dipakai (`ppt/fonts/fontN.fntdata`,
  `p:embeddedFontLst` dengan panose, `embedTrueTypeFonts="1"`); font katalog diekspor dengan spasi baris tepat (poin).
- **Terbukti di Microsoft PowerPoint** pada komputer yang tidak memasang font tersebut: ekspor PDF PowerPoint memakai
  Fraunces/Outfit, Lilita One/Nunito, Bebas Neue/Barlow dari file tertanam. Catatan uji: `Slide.Export` (PNG) lewat COM
  tidak memakai font tertanam, jadi uji visual memakai SaveAs PDF lalu dirender.
- Tab Tampilan: pilihan "Huruf"; prompt AI memilih pasangan font sesuai suasana topik; 10 contoh gaya memakai font baru.
  Pratinjau browser memuat font lewat `fonts.css` (dicek: Fraunces 700, Outfit 400/700 termuat).
- Tes: `scripts/presentation-fonts.test.ts` (file font, metrik, header EOT, isi PPTX). 347 tes lulus.

### 24.3 Hasil Fase 1c: 8 template ala Canva (2026-11-15)

Deck baru memakai `design.kit` dan renderer baru `src/lib/presentation/kits.ts` (deck lama tanpa kit tetap memakai
renderer lama). Tiap kit meniru satu template yang dikirim pemilik; warna/font tetap bisa diganti di tab Tampilan:
- **Estetik:** Scrapbook Denim (denim bertepi sobek, pita kotak-kotak cat air, kancing, bintang, bingkai jahitan, judul
  di label perangko bertekstur denim), Kliping Kertas (lembar kertas kusut sobek, koran, kertas kotak, glitter, kupu-kupu,
  kilau, judul sampul huruf tempel di ubin bulat/kotak, kartu kertas dengan selotip), Kertas Vintage (kertas biru kusut,
  buku catatan bergaris kotak berspiral + klip kertas + ekor balon bicara, kartu kertas tua tepi perangko, kilau emas,
  segel foto bundar), Cat Air (noda cat air berlapis, coretan doodle, kartu tepi bergelombang, judul tulisan tangan).
- **Rapi/formal:** Korporat Navy (foto dipotong diagonal + segitiga aksen, grid titik, blok daun, kartu putih dengan
  lingkaran panah, judul dua warna), Seminar Minimal (pita biru muda, huruf kapital klasik, bingkai garis berujung bulatan,
  tab di tepi, kotak judul gelap tersambung garis, catatan kaki "JUDUL | 04"), Penelitian Modern (garis kontur bergelombang,
  garis tipis atas-bawah, kapsul gradien, kartu gradien dengan tab kapsul), Geometris Biru (persegi membulat miring di
  sudut + garis luar, lingkaran krem, ">>>", judul tengah dua warna dengan pemisah tiga titik, kartu dengan lingkaran nomor).
- Tekstur prosedural milik sendiri (`scripts/build-presentation-assets.ts` → `public/aset-presentasi/*.png`: denim,
  gingham, 3 noda cat air, kertas kusut, kertas kotak, kertas tua, glitter, koran). Abu-abu lalu diwarnai **duotone** dari
  warna deck (SVG `feColorMatrix` di pratinjau, `<a:duotone>` di PowerPoint), jadi mengikuti warna pilihan pengguna.
- Bentuk baru (`kit-shapes.ts`): tepi sobek, zig-zag, perangko, tepi bergelombang, bintang, kilau, bunga, spiral, panah
  coretan, gelombang, kupu-kupu, klip kertas, rotasi bentuk. Renderer/ekspor mendukung: garis putus-putus, garis terbuka,
  gradien, judul dua warna (run per kata), garis tepi & bayangan huruf, jarak huruf, rotasi dan duotone gambar.
- Komposisi isi bersama dengan kait kit: kartu kini setinggi isinya (tidak lagi kartu tinggi kosong), teks lebih besar,
  label diperkecil otomatis bila kata terpanjang tidak muat; foto tanpa gambar memakai bidang gradien berbentuk bingkai.
- Ekspor: tekstur dibaca dari disk, file media identik disatukan (PPTX 0,2-2,7 MB untuk 11 slide). Bug lama ikut
  diperbaiki: regex bingkai foto di ekspor berisi karakter backspace sehingga foto berbingkai poligon tidak pernah terpotong
  bentuknya di PPTX.
- Template lama (10 gaya frame) diganti 8 template kit di "Contoh tampilan" dan daftar templateId untuk AI.
- Dicek: render Microsoft PowerPoint (ekspor PDF) 8 kit × 11 komposisi, dan pratinjau browser (tekstur + duotone tampil).
  Tes `scripts/presentation-kits.test.ts`; 351 tes lulus.
- Belum (Fase 3): ilustrasi tematik (ikan, monster, 3D, benda potongan) dibuat AI per presentasi; garis tepi huruf tebal
  dihindari karena PowerPoint menggambarnya di atas huruf.

### 24.4 Fase 2 animasi: rancangan teknis (2026-11-15; sudah dikerjakan, hasil di 24.5)

Status: kode belum diubah sama sekali. Pemilik meminta dicatat dulu agar bisa dilanjutkan AI lain. Bagian ini adalah
hasil membaca kode dan rencana kerja yang siap dieksekusi. Keputusan yang berlaku: **K23 dikoreksi pemilik 2026-11-15** —
animasi **wajib ditanyakan** ke pengguna; bila pengguna menolak atau tidak menjawab → **tanpa animasi (none)** (bukan
default Halus). Pemilik sudah setuju satu commit + `git push origin main` per tahap.

**Kondisi kode sekarang (titik yang akan diubah)**
- `src/lib/presentation/model.ts:22` `SLIDE_MOTIONS = ["none","fade","push","reveal"]`; `slideVisualSchema` (baris ~70)
  mewajibkan `motif`, `background`, `motion`. `deckSchema` belum punya field animasi. Contoh deck bawaan (baris ~228)
  memakai fade/push/reveal.
- `src/lib/presentation/export-pptx.ts:149-157` hanya menulis `<p:transition>` (fade atau push) dan, untuk `reveal`,
  satu efek fade pada judul lewat `entranceXml()` (baris ~280). Struktur `<p:timing>` di fungsi itu sudah terbukti
  dibaca PowerPoint (pembungkus click group + bldLst wajib ada). Setiap elemen scene diekspor dengan
  `objectName = studio-<indexElemen>` (baris 79), jadi `spid` dicari dari `<p:cNvPr id="N" name="studio-i">`.
  Teks = `p:sp` (bayangan teks jadi efek shadow, bukan elemen terpisah), bentuk = `p:sp`, gambar = `p:pic`,
  garis = bentuk line (cek apakah `p:cxnSp` atau `p:sp`).
- `src/components/presentation/SlidePlayer.tsx:18,41` memasang `data-motion` pada pembungkus slide; CSS di
  `presentation.module.css` baris ~808-845 (keyframes slideFade, slidePush, textReveal), ~1081-1092 (khusus player),
  ~1126-1135 (`prefers-reduced-motion` mematikan semua). Selektor lama `svg>[data-edit-key=title]` (anak langsung).
- `src/components/presentation/VisualControls.tsx:14,35,73` pilihan animasi per slide (Tanpa/Memudar/Bergeser/Judul muncul).
- `src/components/presentation/PresentationWorkspace.tsx:297` slide baru menyalin motion; `:308 setAllMotion()`;
  `:329` tab Tampilan berisi select "Animasi semua slide" + tombol "Lihat saat pindah slide" (membuka SlidePlayer).
- `src/lib/server/presentasi/chat.ts:203` paragraf DESAIN KHUSUS: "Animasi (motion) mengikuti keinginan pengguna ...
  bila belum dibahas, pakai fade atau reveal"; `:204` FORMAT SLIDE menyebut `motion: none|fade|push|reveal`;
  deskripsi tool `askUser` (baris ~38) hanya menyebut tujuan/audiens/durasi/kepadatan.
- `src/lib/server/presentasi/state.ts:70-80` `planInputSchema` (goal, audience, minutes, density, templateId, design,
  slides, images, omitted); `:14` `generateSchema.motion`; `:181-187` operasi generate menerapkan motion ke semua slide.
- `src/lib/server/presentasi/repository.ts:248 planDesign()` dan `:444` tempat desain rencana dipasang ke deck saat
  chat selesai (`finishDraftDeck` -> `commitPresentationRun`). Di titik `:444` itu animasi rencana juga dipasang.
- `src/lib/server/presentasi/assistant.ts:58,63` prompt mode lama (commit_deck) juga menyebut fade/push/reveal.
- Renderer: deck ber-kit `src/lib/presentation/kits.ts` (`KitCtx`, `layoutKitSlide` baris ~744, komposisi bersama
  agenda/bullets/cards/stats/process/quote/photo/figure, `cardRow`/`cardLabelText`), deck desain lama `design.ts`,
  deck paling lama `layout.ts`. Elemen yang bisa diedit punya `editKey` (title, eyebrow, body-0..3, art).
  SVG pratinjau dari `renderSlideSvg()` di `layout.ts:399`.

**Model data (aman untuk data lama)**
1. `model.ts`: tambah `ANIMATION_PRESETS = ["none","halus","dinamis","ceria","ketik"]`. `SLIDE_MOTIONS` diperluas menjadi
   `["none","fade","push","reveal","halus","dinamis","ceria","ketik"]` (nilai lama tetap diterima).
2. `deckSchema`: tambah `animation: z.enum(ANIMATION_PRESETS).optional()` = preset per deck.
3. `slideVisualSchema`: `motion` dijadikan **opsional**. Tanpa `motion` = ikut preset deck. Nilai lama dipetakan saat
   dibaca: fade -> halus, reveal -> halus, push -> dinamis.
4. Fungsi `slideAnimation(deck, slide)` = `normalize(slide.visual?.motion) ?? deck.animation ?? "none"`. Deck lama tanpa
   field baru tetap tanpa animasi, kecuali slide yang dulu memang diberi fade/push/reveal (kini tampil lebih kaya).

**Urutan muncul elemen (sama untuk web dan PPTX)**
1. File baru `src/lib/presentation/motion.ts` berisi `buildPlan(scene, preset)` ->
   `{ transition: "none"|"fade"|"push", steps: [{ group, effect, delayMs, durationMs, elements: number[] }] }`.
   Urutan grup: judul (termasuk eyebrow) -> gambar (art) -> body-0, body-1, body-2, body-3 (satu per satu) -> dekorasi.
   Jeda antargrup ±300 ms; Ketik: grup berikut mulai setelah judul selesai (jumlah kata × ±120 ms).
2. Elemen diberi penanda opsional `build?: "title"|"art"|"deco"|"body-N"` (di `EditableElement`, `layout.ts:10`).
   Bila tidak ada penanda, dipakai `editKey` (title/eyebrow -> title, art -> art, body-i -> body-i). Gambar selebar
   slide (latar) dan elemen tanpa penanda tetap diam (terlihat sejak awal), jadi latar dan bingkai tidak ikut hilang.
3. Di `kits.ts` tambah `KitCtx.tag(build, fn)`: semua elemen baru yang dibuat di dalam `fn` diberi `build` (pakai Set
   elemen sebelum/sesudah, karena `behind()` menyisipkan di tengah). Dipasang di: `kit.heading` -> title; tiap baris
   agenda, poin bullets (penanda + teks), kartu `cardRow`/`cardLabelText`, kartu stats, simpul + kartu process -> body-i;
   foto -> art; quote (tanda kutip + kutipan) -> title. Dekorasi: elemen kecil dari `kit.page()` (w ≤ 3, h ≤ 3,
   luas ≤ 3 inci², bukan tekstur besar) diberi `build: "deco"`. Sampul/penutup/section: hanya elemen ber-editKey yang
   bergerak, pelat dan kapsul diam.
4. Deck `design.ts` dan `layout.ts` cukup memakai pemetaan `editKey` (tanpa penanda tambahan).

**Efek per preset**
| Preset | Transisi slide | Judul | Gambar | Poin | Dekorasi |
|---|---|---|---|---|---|
| Halus | fade | fade | fade | fade bertahap | fade |
| Dinamis | push | float in (naik) | wipe dari kiri | float in bertahap | zoom |
| Ceria | fade | pop (zoom memantul) | zoom | float in bertahap | pop |
| Ketik | fade | muncul per kata | fade | wipe dari kiri | fade |

**Pratinjau web (mode Tayangkan)**
1. `renderSlideSvg(scene, plan?)`: bila `plan` diberikan, setiap elemen dalam satu langkah dibungkus
   `<g data-build="<efek>" style="animation-delay:..ms;animation-duration:..ms">` (bayangan teks ikut dalam g yang sama).
   Untuk Ketik, judul dipecah `<tspan>` per kata dengan delay sendiri; animasikan `fill-opacity`/`stroke-opacity`
   (opacity pada tspan tidak andal). Tanpa `plan` keluaran SVG tidak berubah (editor dan thumbnail aman).
2. CSS: keyframes fade, rise (translateY), pop (scale 0.4 -> 1.08 -> 1 dengan `transform-box: fill-box;
   transform-origin: center`), wipe (clip-path inset), word; `animation-fill-mode: both`. Transisi slide memakai
   slideFade/slidePush yang sudah ada pada pembungkus. `prefers-reduced-motion: reduce` -> semua animasi mati dan elemen
   langsung tampil. Selektor lama `svg>[data-edit-key=title]` diganti.
3. `SlidePlayer.tsx`: hitung `slideAnimation(deck, slide)` lalu `buildPlan`, kirim ke `renderSlideSvg`; `key={slide.id}`
   sudah membuat animasi diputar ulang saat pindah slide. Catatan kaki player tetap.

**PPTX**
1. Ganti `entranceXml(target)` dengan `timingXml(steps)`: satu click group otomatis (pola lama: `delay="indefinite"` +
   `evt="onBegin"`), di dalamnya satu `p:par` berisi banyak efek `nodeType="withEffect"` dengan `p:cond delay` sesuai
   langkah (semua otomatis, klik presenter tetap pindah slide). id `p:cTn` berurutan unik. `bldLst`: `<p:bldP spid
   grpId="0" animBg="1"/>` hanya untuk target `p:sp` (bukan `p:pic`).
2. Efek: Fade presetID 10 (`animEffect filter="fade"`); Float In presetID 42 (fade + `anim ppt_y` dari `#ppt_y+0.1`);
   Fly In presetID 2 (subtype 8 = dari kiri); Zoom presetID 53 subtype 16 (`ppt_w`/`ppt_h` dari 0 + fade); Pop = Zoom
   dengan `p:tavLst` 0 -> `#ppt_w*1.1` -> `#ppt_w`; Wipe presetID 22 subtype 8 (`filter="wipe(left)"`); Ketik = Fade
   dengan `<p:iterate type="wd"><p:tmAbs val="120"/></p:iterate>` sebelum `p:childTnLst` (bldP tanpa animBg).
3. **Cara paling aman mendapatkan XML yang benar**: buat contoh di PowerPoint asli lewat COM (`Shapes.AddTextbox`,
   `TimeLine.MainSequence.AddEffect(shape, msoAnimEffectFade/Fly/Zoom/Wipe/Float, ...)`, atur `Timing.TriggerType`
   = withPrevious dan `TriggerDelayTime`, `EffectInformation`/`TextUnitEffect` per kata), simpan PPTX, buka zip, salin
   pola XML-nya ke `timingXml`. Jangan menebak nama atribut.
4. Transisi: halus/ceria/ketik `<p:fade/>`, dinamis `<p:push dir="l"/>`, none tanpa `<p:transition>`.

**AI dan tab Tampilan**
1. `planInputSchema`: tambah `animation: z.enum(ANIMATION_PRESETS).optional()`. Di `repository.ts:444` (chat selesai,
   tidak ada slide terkunci) pasang `deck.animation = plan.animation ?? state.deck.animation ?? "halus"` (K23) dan hapus
   `visual.motion` dari slide AI yang tidak terkunci agar semua ikut preset deck.
2. Prompt `chat.ts`: ALUR/DESAIN KHUSUS: sebelum setPlan, bila pengguna belum menyebut animasi, tanyakan sekali lewat
   askUser "Mau ditambah animasi?" dengan pilihan Tanpa / Halus / Dinamis / Ceria (Ketik boleh disebut sebagai tambahan);
   isi `setPlan.animation` (none|halus|dinamis|ceria|ketik); bila tidak dijawab, halus. FORMAT SLIDE: jangan mengisi
   `visual.motion`. Perbarui juga deskripsi tool askUser agar animasi termasuk hal yang boleh ditanyakan. Gabungkan
   dengan pertanyaan lain bila memungkinkan supaya giliran tanya tidak bertambah banyak.
3. `assistant.ts` (mode lama) dan `state.ts` generate: biarkan menerima nilai lama; teks prompt boleh menyebut preset baru.
4. Tab Tampilan (`PresentationWorkspace.tsx:329`): select "Animasi" berisi Tanpa / Halus / Dinamis / Ceria / Ketik,
   mengubah `deck.animation` dan menghapus `visual.motion` semua slide (opsi "Berbeda per slide" bila ada slide yang
   menimpa). `VisualControls.tsx`: pilihan per slide "Ikuti deck" + 5 preset. Slide baru (`:297`) tidak menyalin motion.

**Uji dan verifikasi**
- Tes baru (mis. `scripts/presentation-motion.test.ts`): normalisasi nilai lama, `buildPlan` (urutan grup, jeda, latar
  tetap diam), XML timing PPTX per preset (jumlah efek = jumlah elemen berpenanda, spid cocok dengan `studio-i`, presetID,
  iterate untuk Ketik, transisi push untuk Dinamis), deck lama tanpa animasi menghasilkan XML yang sama seperti sebelum.
- `npx tsc --noEmit -p .`, eslint file yang diubah, `npm test` (sebelum Fase 2: 351 tes lulus).
- PowerPoint asli: ekspor deck contoh per preset, buka lewat COM, periksa `Slides(i).TimeLine.MainSequence.Count`,
  `EffectType`, `Timing.TriggerDelayTime` tiap efek (bukti PowerPoint membaca timing), dan pastikan tidak ada dialog
  perbaikan file. `SlideShowSettings.Run()` untuk dicek manual pemilik. Gambar statis (SaveAs PDF 32 + pymupdf) hanya
  untuk memastikan tampilan akhir tidak berubah. Skrip bantu lama: folder catatan sesi
  `side-session-notes/local_bf3c10e7-.../` (`review-deck.mts`, `review.sh`, `sheet.py`, `render-ppt.ps1`).
- Pratinjau browser: buka mode Tayangkan, cek elemen muncul bertahap per preset dan mati saat reduced motion.

**Urutan kerja yang disarankan**: model + motion.ts + tes -> penanda grup di kits.ts -> PPTX timing (mulai dari XML
contoh buatan PowerPoint) -> web player + CSS -> prompt AI + plan + repository -> tab Tampilan/VisualControls -> verifikasi
PowerPoint dan browser -> tulis hasil singkat di sini (ganti judul jadi "Hasil Fase 2") -> satu commit + push.


### 24.5 Hasil Fase 2 animasi (2026-11-15, SELESAI)

Dikerjakan dua tahap: AI lain lewat bridge (tanpa bisa menjalankan tes), lalu diperiksa dan dilengkapi di Claude Code.
Pemeriksaan menemukan klaim yang belum benar (prompt AI belum menanyakan animasi, 7 tes gagal, PPTX hanya fade);
semuanya sudah diperbaiki di bawah ini.

Keputusan: **K23 dikoreksi pemilik** — animasi wajib ditanyakan; pengguna menolak atau tidak menjawab → tanpa animasi.

Perubahan kode:
- `model.ts`: `ANIMATION_PRESETS` (none|halus|dinamis|ceria|ketik), `deck.animation?`, `slide.visual.motion` opsional
  (tanpa motion = ikut deck), `slideAnimation(deck, slide)`; nilai lama fade/reveal -> halus, push -> dinamis.
- `motion.ts` (baru): `buildPlan(scene, preset)` = urutan judul -> gambar -> poin satu per satu -> dekorasi dengan jeda
  bertahap (300 ms antargrup, 250 ms antarpoin; Ketik menunggu judul selesai). Latar (gambar peran background/selebar
  slide) dan elemen tanpa grup tetap diam. Efek per preset:
  | Preset | Transisi | Judul | Gambar | Poin | Dekorasi |
  |---|---|---|---|---|---|
  | Halus | fade | fade | fade | fade | fade |
  | Dinamis | push | float in (naik) | wipe dari kiri | float in | zoom |
  | Ceria | fade | pop (zoom memantul 112%) | zoom | float in | pop |
  | Ketik | fade | per kata (jeda 120 ms) | fade | wipe dari kiri | fade |
- `kits.ts`: `KitCtx.tag(grup, fn)`; kartu/baris agenda/poin + penanda/angka stats/simpul alur ikut grup poinnya, foto
  ikut grup gambar, tanda kutip ikut judul, dekorasi kecil dari latar (≤ 3 inci) jadi grup dekorasi. Deck lama
  (`design.ts`, `layout.ts`) memakai pemetaan `editKey`.
- Pratinjau web (`layout.ts` `renderSlideSvg(scene, plan?)`, `SlidePlayer.tsx`, CSS): `<g data-build>` + jeda inline,
  keyframes fade/rise/zoom/pop/wipe; Ketik memecah judul jadi `<tspan data-word>` per kata (animasi `fill-opacity`).
  Tanpa `plan` SVG tidak berubah (editor dan thumbnail). `prefers-reduced-motion` mematikan semua animasi.
- PPTX (`export-pptx.ts` `timingXml`): satu efek masuk per shape (teks, bentuk, gambar), semua otomatis "With Previous"
  dengan delay bertahap; Fade (presetID 10), Float In (42, `ppt_y` dari `#ppt_y+.1`), Zoom (53/16, `ppt_w/ppt_h` dari 0),
  Pop (53/16 dengan keyframe `#ppt_w*1.12`), Wipe (22/8, `wipe(left)`), Ketik = Fade + `<p:iterate type="wd">`.
  `bldP` hanya untuk `p:sp`. Deck tanpa animasi tidak mendapat `<p:transition>`/`<p:timing>`.
- AI (`chat.ts`): ALUR dan DESAIN KHUSUS mewajibkan bertanya lewat askUser ("Mau ditambah animasi slide?" Tanpa / Halus /
  Dinamis / Ceria / Ketik), mengisi `setPlan.animation`, tidak menjawab → none, tidak mengisi `visual.motion`.
  `repository.ts`: saat chat selesai memasang `deck.animation` dari rencana (atau deck lama), dan membuang `visual.motion`
  yang dibuat AI sendiri (pilihan per slide milik pengguna dipertahankan). `assistant.ts` (mode lama) ikut diperbarui.
- UI: tab Tampilan "Animasi" per deck (menampilkan "Berbeda per slide" bila slide menimpa), `VisualControls` per slide
  "Ikuti deck" + 5 preset; slide baru tidak menyalin motion.

Verifikasi:
- `npx tsc --noEmit`, eslint file yang diubah, `npm test`: **355 tes lulus** (tes lama player/workspace/PPTX disesuaikan,
  tes baru `scripts/presentation-motion.test.ts`: data lama, urutan grup 8 kit, SVG per kata, XML timing per preset).
- **Microsoft PowerPoint asli** (COM) membuka PPTX contoh tanpa perbaikan dan membaca semua efek: jenis 10 Fade,
  39 Float In (Ascend), 48 Zoom (FadedZoom), 22 Wipe; pemicu With Previous; delay 0 / 0,30 / 0,55 / 0,80 / 1,05 s;
  Ketik terbaca "By word" (TextUnitEffect 2); transisi Fade Smoothly / Push. Belum diputar manual di Slide Show.
- Browser (Chrome headless, animasi dihentikan pada waktu tertentu lewat Web Animations API): semua grup tampil penuh
  di akhir (opacity 1, transform normal), Ketik pada 200 ms: kata 1 = 0,84, kata 2 = 0,40, kata 3-4 = 0.
  Alat uji di folder catatan sesi (`motion-check.mts`, `motion-ppt.ps1`, `motion-page.mts`, `probe.js`).

Belum: animasi keluar/penekanan, Morph antar-slide, dan pratinjau animasi di kanvas editor (hanya di mode Tayangkan).

## 25. Pindah provider Sumopod (2026-11-24, DIBATALKAN 2026-11-28)

- Status: **dibatalkan**. Pemilik kembali sepenuhnya ke MindAku (K24).
- Semua perubahan kode Sumopod (termasuk pemisahan `AI_MODEL_VISION`) dibuang dan tidak di-commit.
  Kode kembali seperti sebelum rencana ini: gambar dibaca dengan model review (`AI_MODEL_REVIEW`).

## 26. Hemat biaya cache AI di MindAku (2026-11-28, SELESAI, commit di branch `perf/ai-cache-stabil`)

**Masalah (audit 2026-11-28):** tulis cache di MindAku ±16x harga input (Sonnet: input/baca cache $0,70,
tulis cache ±$11,20 per 1 juta token). Di loop agent, cache baca tetap ±8.045 token sementara tulis cache
naik ±1,3–2 ribu per langkah. Penyebab: system prompt agent (di depan seluruh riwayat) berubah setiap langkah
karena (1) nonce acak `wrapUntrusted`, (2) status Laporan/Presentasi (sumber, brief, deck, rencana, gambar)
ada di system prompt, (3) jam dan menit di prompt Tugas. Riwayat sendiri sudah ditambahkan dengan benar
sebagai pesan baru.

**Perubahan (branch `perf/ai-cache-stabil`):**
1. `src/lib/ai/guard.ts`: `stableNonce(seed, label)` (SHA-256 ID run + label). Pembatas tetap aman karena
   tag palsu di isi dinetralkan.
2. `src/lib/server/agent-runs/engine.ts`: driver boleh punya `stateBlocks()`. Engine mengirim status sebagai
   pesan user berlabel "STATUS KERJA TERBARU" di akhir riwayat, hanya blok yang berubah, dan hanya bila semua
   tool call terakhir sudah punya hasil (`canAppendStateMessage`). Laporan (`laporanSystemPrompt` +
   `laporanStateBlocks`) dan Presentasi (`chatSystemPrompt` + `chatStateBlocks`, juga mode generate/revise)
   dipisah: system prompt hanya aturan tetap. `evidenceFrom` mengabaikan pesan status (deck tidak dihitung
   sebagai bukti kutipan, sama seperti saat masih di system prompt).
3. `src/lib/server/tugas/assistant.ts`: hanya tanggal, tanpa jam dan menit.
4. `ai_usage` mencatat `cache_read_tokens`, `cache_write_tokens`, `run_id`, `step`, `usage_raw`. ID run dan
   langkah dikirim engine lewat header internal yang dihapus di `budgetedAiFetch` sebelum ke provider.
   Nama kolom cache MindAku belum diketahui; beberapa format umum dibaca, objek usage mentah disimpan.
   Migrasi `20261128000000_ai_usage_cache` + `database-hotfix-2026-11-28-ai-usage-cache.sql`. Sebelum SQL
   dijalankan, pencatatan jatuh ke kolom lama (tidak hilang).
- Tes: `scripts/ai-cache-stability.test.ts` (system prompt identik huruf per huruf). Tes lama
  `presentation-chat` dan `presentation-server` disesuaikan (memeriksa gabungan system prompt + status).
  `tsc` bersih, eslint bersih, 362/362 tes lulus. Belum diuji dengan panggilan API sungguhan.
- `compactMessages` tidak diubah. Di bawah 260.000 karakter tidak berpengaruh (langsung kembali tanpa memangkas).

**Sisa:** pemilik menjalankan SQL hotfix, deploy, lalu cek log MindAku (cache baca ≈ total konteks langkah
sebelumnya, tulis cache kecil). Biaya cache belum dihitung di panel biaya rupiah (usulan nomor 6).

**Status 2026-11-29:** SQL hotfix sudah dijalankan pemilik (5 kolom ada), env sudah ke MindAku, `/api/admin/ai-check`
lulus, commit `4cca249` sudah di main dan aktif di produksi. Uji cache sungguhan (Laporan mode deep + SELECT
`ai_usage` dengan `run_id IS NOT NULL`) menunggu maintenance dimatikan.

## 27. Verifikasi deploy tetap lulus saat mode maintenance (2026-11-29, SELESAI, commit `b94f5f6`, deploy hijau)

**Masalah:** deploy `4cca249` berhasil (`/login` sudah menyajikan rilis baru), tetapi langkah "Verify Active
Production Release" merah 12 kali dengan HTTP 503. Penyebabnya mode maintenance sedang aktif dan menutup
`/api/release` serta `/` untuk pengunjung tanpa login. Pemilik ingin maintenance tetap aktif sampai siap.

**Perubahan (branch `fix/deploy-verify-maintenance`):**
- `src/lib/server/maintenance.ts`: `/api/release` masuk daftar path yang tetap terbuka saat maintenance
  (cocok persis, `/api/release/x` tidak ikut).
- `src/app/api/release/route.ts`: mengembalikan `{ commit, maintenance }`. Tidak ada pesan maintenance, jam selesai,
  atau data lain. Status maintenance memang sudah terlihat publik lewat respons 503.
- `.github/workflows/deploy.yml`: commit tetap wajib sama. Bila `maintenance === true`, HTML rilis dicek di
  `/login` saja; bila tidak, tetap `/` dan `/login`. Deploy yang benar-benar gagal (commit beda, halaman error,
  penanda rilis tidak ada) tetap merah setelah 12 percobaan.
- Tes: `scripts/maintenance.test.ts` (path baru, proxy meloloskan `/api/release`, isi route, logika workflow) dan
  `scripts/deployment.test.ts` disesuaikan (respons baru, daftar halaman). `tsc` bersih, eslint bersih pada file
  yang diubah, 364/364 tes lulus.

## 28. Hemat biaya audit Laporan (2026-11-29, SELESAI, commit `13c74e8`, deploy hijau)

**Temuan dari log MindAku dan `ai_usage` (laporan "Aplikasi web chatbot", 2026-11-29 17.53–18.05 WIB):**
- Tarif hasil hitungan dari log (claude-sonnet-5): input, baca cache, dan output sama-sama $0,70 per 1 juta;
  tulis cache ±$6,40 per 1 juta (±9x). Baca cache tidak lebih murah, jadi setiap token yang ditulis ke cache adalah
  biaya tambahan. Cache dinyalakan otomatis oleh MindAku (aplikasi tidak mengirim `cache_control`) dan tidak bisa dimatikan.
- `ai_usage` mencatat cache dengan benar (cocok dengan log MindAku). `created_at` disimpan dalam UTC.
- Biaya teks laporan ±$2,76; ±$1,23 terbuang: 4 audit bab mentok batas output 6.000 lalu dibuang ("versi awal
  dipertahankan"), dan auditor akhir mentok 4.000 sehingga JSON terpotong ("Auditor AI tidak tersedia").
- Cek lokal menandai "## Bab" yang langsung diikuti "### x.1" sebagai heading kosong. Hampir semua bab jadi dianggap
  bermasalah (contoh di panel: `heading kosong: "Pendahuluan"`), dan di audit akhir tercatat tingkat "sedang".

**Perubahan:**
1. `generate-report.ts` `auditOutputBudget`: batas output audit bab mengikuti panjang bab (±3 karakter per token
   + 4.000), minimal 6.000, maksimal `AUDIT_MAX_TOKENS` 32.000; batas waktu ikut menyesuaikan (150–280 dtk). Bab
   yang pasti tidak muat tidak dipanggil ke AI. `final-review.ts`: auditor akhir 4.000 → 8.000.
2. `auditChapter`: bab yang lolos semua cek lokal (tanpa masalah dan tanpa kemiripan sumber) tidak dikirim ke AI.
   Perbaikan atas temuan auditor akhir tetap selalu dijalankan. Alasan dilewati tercatat di langkah job.
   `detectChapterIssues`: heading dianggap kosong hanya bila diikuti heading setingkat/lebih tinggi atau akhir teks.
3. Prompt audit bab: system prompt sama huruf per huruf untuk semua bab dalam satu laporan (aturan + blok referensi
   bernonce tetap); judul, nomor, placeholder, temuan, dan isi bab dipindah ke pesan user. Referensi dipangkas ke
   nomor, 3 penulis, tahun, judul, jenis, tingkat baca, dan abstrak 200 karakter (dulu metadata lengkap + abstrak 500).
- Tes: `scripts/report-audit-cost.test.ts` (tanpa API sungguhan). `tsc` bersih, eslint bersih pada file yang diubah,
  371/371 tes lulus.

**Belum pasti, perlu dicek setelah deploy:** (a) apakah MindAku menerima `max_tokens` sampai 32.000 untuk
claude-sonnet-5; bila ditolak, audit gagal seperti sebelumnya tanpa biaya; (b) apakah audit bab kedua dan seterusnya
membaca cache system prompt (lihat `cache_read_tokens` baris `report-step` audit di `ai_usage`). Itu bergantung pada
letak titik cache otomatis MindAku.

**Hasil uji di produksi (laporan "Perancangan dan Pembuatan Website Penjualan Bunga", 2026-11-29 12.56–13.02 UTC):**
- Keempat audit bab dilewati ("pemeriksaan otomatis bersih, audit AI dilewati"). Biaya teks ±$1,10 untuk 6.429 kata
  (±$0,17 per 1.000 kata); sebelumnya ±$2,76 untuk 12.497 kata (±$0,22 per 1.000 kata).
- Butir (a) dan (b) di atas belum teruji karena tidak ada bab yang diaudit AI.
- Auditor akhir masih gagal: output tepat 8.000 token, lalu "Jawaban auditor bukan JSON yang valid" (±$0,21 terbuang).
  Angka Reasoning di MindAku = 0, jadi 8.000 token itu kemungkinan besar teks jawaban. Ditangani di bagian 29.

## 29. Auditor akhir Laporan: JSON vonis tidak lagi dibuang saat terpotong (2026-11-29, SELESAI, commit `3891d6c`)

Disetujui pemilik (usulan 1–3). Hanya `src/lib/report/final-review.ts` dan tesnya yang diubah; `max_tokens` tetap 8.000.
1. Prompt `reviewReport`: jawaban harus satu objek JSON yang dimulai "{" dan diakhiri "}", tanpa pengantar atau blok
   kode; paling banyak 10 masalah (dulu 15), masalah ringan yang serupa digabung; "ringkasan" maks. 300 karakter,
   "masalah" dan "perbaikan" maks. 200 karakter. Kode juga memangkas ke 10 temuan.
2. `parseVerdictJson` (kini diekspor, mengembalikan `{ data, truncated }`): bila JSON tidak utuh, ambil `vonis`,
   `ringkasan`, dan setiap objek di `masalah` yang sudah tertutup lengkap (pemindai sadar string, jadi kurung kurawal
   atau tanda kutip di dalam teks tidak mengacaukan). Bila tidak ada satu pun temuan lengkap, tetap dianggap gagal,
   karena vonis tanpa temuan tidak bisa dipercaya. Bila diselamatkan: log job "Jawaban auditor terpotong
   (finish_reason=…, N karakter); M temuan lengkap tetap dipakai", ditambah satu catatan "ringan" bahwa sebagian temuan
   mungkin tidak tercatat. Vonis tetap ditentukan dari tingkat masalah, bukan dari kata "lulus" model.
3. Penyebab gagal tercatat di log job: pesan "Auditor AI tidak tersedia (Jawaban auditor bukan JSON yang valid
   (finish_reason=…, … token output, … karakter, awal: "…200 karakter pertama…")…)". Potongan pesan error dinaikkan
   dari 120 ke 330 karakter agar muat dalam batas log 400 karakter. Batch yang gagal pada laporan multi-batch juga
   dicatat satu per satu.
- Tes: 4 tes baru di `scripts/report-audit-cost.test.ts` (tanpa API sungguhan): batas di prompt, JSON terpotong
  diselamatkan, JSON utuh/lebih dari 10 temuan, terpotong tanpa temuan lengkap dengan penyebab di log (≤400 karakter).
  `tsc` bersih, eslint bersih pada file yang diubah, 375/375 tes lulus.
- Perlu dicek setelah deploy: isi log auditor akhir pada laporan berikutnya (finish_reason dan awal jawaban) untuk
  memastikan penyebab 8.000 token output.
- Status: SELESAI, commit `3891d6c`, deploy hijau (2026-11-29).

## 30. Hemat gambar AI dan batas output bab (2026-11-29, SELESAI, commit `41960be`, deploy hijau)

**Data (ai_usage 30 hari + log MindAku akun web, 2026-11-29):**
- Tarif MindAku menurut daftar harga: claude-sonnet-5 input/output/baca cache $0,70, tulis cache $4,00 per 1 juta;
  deepseek-v4-pro $0,60 semua; gpt-image-2 $1,00. Yang tertagih di log 29/11: tulis cache sonnet ±$6,40 per 1 juta
  (di atas daftar harga) dan gpt-image-2 **$1,00 per gambar** (±21–30 dtk).
- Perkiraan 30 hari: gambar AI 20 × $1 = ±$20 (pos terbesar); `report-step` sonnet ±$6,9 (sebelum bagian 28–29);
  agent Laporan ±$3,2; agent Presentasi ±$0,7; sisanya < $0,4. Diagram/UML tidak muncul di `ai_usage` (belum dicek:
  tidak dipakai atau tidak tercatat).
- Ilustrasi Laporan otomatis 1–2 gambar per laporan = $1–2, setara/lebih mahal dari seluruh teks laporan (±$1,10).
- 3 dari 4 bab laporan bunga mentok 8.000 token lalu dilanjutkan; tiap lanjutan membaca ulang ±21 ribu token dan
  menulis ±7–9 ribu token teks lama ke cache (±$0,06 dan ±30 dtk per lanjutan).
- **Temuan penting:** `client.ts` membatasi `max_tokens` semua panggilan chat ke 8.000 (`MAX_OUTPUT_TOKENS_CAP`), dan
  `ai-budget.ts` menolak > 8.000. Jadi batas audit bab 32.000 dari bagian 28 **tidak pernah berlaku** di produksi
  (diam-diam dipotong ke 8.000). Diperbaiki di sini.

**Perubahan:**
1. K28 `report-jobs.ts`: ilustrasi Laporan tidak lagi memulai job gambar. Log job mencatat "N ilustrasi AI tidak dibuat
   otomatis…"; placeholder tetap dan finalisasi tetap memasang gambar bila pengguna membuatnya lewat asisten Laporan.
2. K29 `client.ts`: penyedia gambar opsional terpisah (`AI_IMAGE_BASE_URL`, `AI_IMAGE_API_KEY`). Tanpa
   `AI_IMAGE_BASE_URL` perilaku sama seperti sebelumnya. Bila diisi: gambar hanya boleh ke URL itu dengan key-nya
   sendiri (key MindAku tidak dipakai sebagai cadangan), chat tetap hanya ke `AI_BASE_URL`; kuota harian dan `ai_usage`
   tetap tercatat lewat `budgetedAiFetch`. Parameter `quality` hanya dikirim untuk model `gpt-image*`; `ai-budget.ts`
   tetap mewajibkan "low" untuk gpt-image dan menolak mutu lebih tinggi untuk model lain. `.env.local.example` dan
   `DEPLOYMENT.md` diperbarui (dokumentasi saja, env produksi tidak diubah).
3. K30 `generate-report.ts`: `CHAPTER_MAX_TOKENS` 16.000 (mode lengkap); bila provider menolak (HTTP 400) dicoba
   lagi dengan 8.000. Batas keras output `MAX_OUTPUT_TOKENS` di `ai-budget.ts` dan `client.ts` dinaikkan 8.000 → 32.000
   (env `AI_MAX_OUTPUT_TOKENS_CAP` tetap bisa menurunkan; **bila env itu diisi 8000, batas lama tetap berlaku**).
- Tes: `scripts/security-ai.test.ts` (penyedia gambar terpisah, key tidak bocor, chat 32.000 tidak dipotong, aturan
  quality), `scripts/report-audit-cost.test.ts` (ilustrasi tidak otomatis, bab 16.000), `scripts/final-review.test.ts`
  (urutan fallback 16.000 → 8.000). Tanpa API sungguhan. `tsc` bersih, eslint bersih, 378/378 tes lulus.
- Catatan: perkiraan biaya rupiah di panel admin (`ai-cost.ts`) tetap memakai harga gambar dari konfigurasi admin,
  jadi gambar dari penyedia gratis tetap terhitung berbayar di perkiraan sampai harga di panel diubah.
- Status: SELESAI, commit `41960be`, merge ke `main`, deploy hijau (2026-11-29).

**Belum dikerjakan (perlu keputusan/uji pemilik):**
- Uji mutu dreamshaper-8-lcm di Studio z0ne. Bila layak: isi env gambar; prompt gambar Presentasi masih berbahasa
  Indonesia dan perlu versi Inggris untuk model berbasis Stable Diffusion; peran "cutout" butuh latar transparan.
- Rancangan: bahan/referensi bab dibuat sama untuk semua bab agar awal prompt bab terbaca dari cache (bab kedua dst.
  tidak menulis ulang ±20 ribu token). Belum diusulkan rinci; ada risiko mutu karena bahan tidak lagi dipilih per bab.
- Cek pencatatan biaya Diagram/UML.

## 31. Batas output Presentasi dan Diagram (2026-11-30, SELESAI, commit `d9ea05a`, deploy hijau)

**Data (ai_usage + log MindAku akun web, 2026-11-29):**
- Auditor Presentasi (`presentasi:audit`): keempat panggilan tercatat berhenti tepat di output 2.000 token. JSON vonis
  terpotong lalu dibuang, sehingga setiap deck berakhir "auditor AI tidak tersedia" (token tetap dibayar, hasil tidak
  dipakai).
- Diagram UML: dua panggilan pembuatan spec berhenti tepat di 2.800 token; diagram konsep satu panggilan berhenti tepat
  di 1.800. JSON terpotong memicu panggilan perbaikan (UML) atau jatuh ke model cepat/diagram cadangan (konsep).
- Agent chat Presentasi sudah memakai prompt stabil untuk cache (bagian 26). Efeknya belum terbukti karena belum ada run
  Presentasi sejak itu (semua baris `agent:presentasi` cache 0).

**Perubahan (K31):**
1. `src/lib/ai/verdict-json.ts` (baru): `parseVerdictJson` dan `describeAnswer` dipindah dari `final-review.ts` agar
   dipakai bersama tanpa memuat modul Laporan. `final-review.ts` mengimpor dan tetap mengekspor `parseVerdictJson`
   (perilaku Laporan tidak berubah).
2. `deck-review.ts`: `DECK_REVIEW_MAX_TOKENS` 4.000; JSON terpotong diselamatkan (temuan lengkap tetap dipakai);
   prompt memakai format wajib yang sama dengan auditor Laporan (maks. 10 masalah, ringkasan ≤300, masalah/perbaikan
   ≤200 karakter). Penyebab gagal/terpotong (finish_reason, token output, panjang, awal jawaban) disimpan di
   `DeckVerdict.aiError` dan `console.warn` `[presentasi:audit]`. Catatan untuk pengguna hanya menyebut alasan singkat
   ("jawaban auditor terpotong", "tidak terbaca", "waktu habis"), tanpa rincian teknis.
3. `pipeline.ts`: `UML_SPEC_MAX_TOKENS` 6.000 untuk pembuatan spec. Klarifikasi 900 dan perbaikan 2.000 tetap.
   Batas waktu model utama 55 dtk tetap berlaku, jadi spec yang sangat panjang tetap bisa jatuh ke model cepat.
4. `render-concept.ts`: `CONCEPT_MAX_TOKENS` 4.000.
- Biaya: provider menagih token yang benar-benar keluar, bukan `max_tokens`; kenaikan batas hanya menambah biaya bila
  jawaban memang lebih panjang, dan sebagai gantinya menghapus panggilan perbaikan/cadangan.
- Tes: `scripts/presentasi-uml-cost.test.ts` (6 tes: batas 4.000/6.000/4.000, JSON auditor terpotong diselamatkan,
  penyebab gagal tercatat, temuan >10 dipangkas); loader `final-review.test.ts` dan `report-audit-cost.test.ts`
  ditambah modul `verdict-json`. Tanpa API sungguhan. `tsc` bersih, eslint bersih, 384/384 tes lulus.

**Hasil uji Laporan setelah bagian 30 (pemilik, 2026-11-30, 20 baris `report-step` 12:37–12:54 UTC):**
- 8 penulisan bab: output 5.600–6.300 token, tidak ada yang mentok 8.000, tidak ada lanjutan → K30 berjalan.
- 2 panggilan auditor akhir (input 41–48 ribu) output **tepat 8.000** → kemungkinan masih terpotong; perlu baris log job
  "Jawaban auditor terpotong (finish_reason=…)" untuk memastikan.
- 10 panggilan putaran perbaikan (input 16–62 ribu). Dua pasang output identik antar-putaran (9.698 dan 6.741 token)
  → putaran kedua tampaknya menulis ulang bab yang sama tanpa perubahan. Catatan audit: 44 penanda `[ISI DATA]` di bab
  Metode "padahal datanya ada di bahan".
- Cache baca 0 di semua baris; tulis cache = seluruh input (±728 ribu token). Biaya 20 baris ini ±$2,9 (harga daftar
  $4/1 juta) s.d. ±$4,7 (tarif tertagih $6,40); output hanya ±$0,09. Putaran perbaikan ±53% dari total.
- DOCX: 5 gambar belum tersedia (Arsitektur, ERD, Activity Diagram, …). Diagram Laporan memakai
  `generateConceptForReport`/`generateUmlForReport`, jalur yang sama dengan batas 1.800/2.800 yang dinaikkan di sini;
  penyebab pastinya perlu baris log job "Diagram … tidak jadi dibuat: …".

**Catatan dari percakapan laporan Pustasi (job `report_973f7136…`, 2026-11-30), RANCANGAN, belum dikerjakan:**
- Bahan: ZIP kode 110 ribu karakter. Asisten hanya membaca dokumen, konfigurasi, `main.dart`, dan model; SQL dan layar
  fitur "dibaca nanti saat menyusun bab". Hasil: 160 penanda `[ISI DATA]` (4 + 10 + 44 + 102) dan auditor menyebut
  datanya ada di bahan. Dugaan: penulis bab tidak menerima bagian bahan yang relevan. Perlu dicek cara bahan
  diteruskan ke penulisan bab sebelum mengubah apa pun.
- Sitasi "Mayharis, 2026 (ambigu)": dua sumber dengan penulis dan tahun sama. Muncul di semua bab dan bertahan 3 kali
  audit, jadi putaran perbaikan AI tidak bisa menyelesaikannya. Usulan: akhiran a/b diberikan otomatis di daftar
  referensi sebelum bab ditulis.
- "sedangkan, 2025" terbaca sebagai sitasi: kemungkinan salah deteksi di pemeriksa sitasi lokal.
- Rencana 8 diagram, hasil 3 diagram; 5 gambar tidak ada di DOCX.
- Kesimpulan: sebagian besar temuan audit tidak bisa diperbaiki oleh putaran AI (data tidak diterima, aturan akhiran
  sitasi), sehingga putaran perbaikan (±53% biaya laporan ini) terbuang. Perbaikan akar masalah sekaligus menghemat
  biaya dan menaikkan mutu.

**Perlu dicek setelah deploy:** satu deck uji Presentasi lalu
`SELECT run_id, step, operation, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, created_at FROM ai_usage WHERE operation LIKE '%presentasi%' AND created_at > '2026-11-30' ORDER BY created_at;`
(cache terbaca di langkah 2 dst., output audit < 4.000, catatan deck tidak lagi "auditor AI tidak tersedia").

## 32. Laporan: bahan kode, sitasi ambigu, putaran perbaikan (2026-11-30, DIKERJAKAN, belum di-commit, branch `perf/laporan-bahan-dan-perbaikan`)

**Hasil penyelidikan (kode dibaca, tidak diubah):**
1. **Bahan kode yang diterima penulis bab sangat sedikit.** `generate-report.ts` `selectSourceMaterial` (baris 721–764):
   tiap sumber menyumbang kepala (kode: 2.400 karakter) + **maks. 4 potongan × 650 karakter**. Dengan satu bahan
   ZIP 110 ribu karakter, penulis bab hanya melihat ±5.000 karakter (±4,5% kode), padahal jatah bahan per bab 16.000.
   Potongan dipilih dari kata kunci judul bab berbahasa Indonesia yang jarang cocok dengan kode; hanya potongan yang
   memuat baris `[file: …route|model|schema…]` mendapat nilai tambahan. Bab panjang yang ditulis per bagian memakai
   pilihan bahan yang sama untuk semua bagian. Ini penyebab utama 160 penanda `[ISI DATA]`.
2. **Putaran perbaikan tidak menerima bahan.** `auditChapter` (baris 1081–1090) hanya mengirim bab, temuan, dan
   referensi; tanpa `sumber`. Prompt perbaikan meminta penanda dibiarkan bila data tidak ada. Akibatnya temuan
   "[ISI DATA] belum diisi" (tingkat sedang, `final-review.ts` baris 88–89) memicu putaran perbaikan yang pasti tidak
   bisa mengisinya, lalu bab ditulis ulang dengan hasil hampir sama (output identik 9.698 dan 6.741 token di dua
   putaran).
3. **Sitasi ambigu tidak pernah bisa diselesaikan.** `auditCitations` (baris 1246–1249) menandai "ambigu; tambahkan
   suffix tahun a/b" bila dua referensi punya nama dan tahun sama, dan prompt penulis berkata "pertahankan suffix a/b
   bila tersedia". Namun tidak ada kode yang memberi akhiran a/b pada referensi, jadi penulis maupun putaran perbaikan
   tidak punya cara menyitasi yang benar. Temuan ini tingkat sedang (baris 97) dan ikut memicu putaran perbaikan.
4. "sedangkan, 2025": salah deteksi sitasi naratif (`authorYearCitations`, baris 1144–1153); kata biasa terbaca
   sebagai nama penulis. Penyebab persis belum dipastikan.

**Usulan (menunggu persetujuan pemilik):**
- A. Bahan kode per bab: potongan dari sumber kode boleh mengisi seluruh jatah 16.000 (tidak dibatasi 4 potongan),
  potongan dikelompokkan per file, dan prioritas file mengikuti jenis bab (perancangan/metode: skema SQL, model,
  migrasi; hasil/implementasi: layar, service, route). Bab yang ditulis per bagian memilih bahan memakai judul
  sub-babnya. Biaya: input bertambah ±3.700 token per panggilan bab (±$0,015–0,024).
- B. Akhiran a/b otomatis: referensi dengan nama dan tahun sama diberi tahun "2026a"/"2026b" di data untuk penulis,
  pemeriksa sitasi, dan daftar pustaka. Tanpa token AI.
- C. Putaran perbaikan diberi bahan bab yang sama dengan penulis (usulan A), sehingga `[ISI DATA]` yang datanya ada
  bisa diisi. Bila putaran berikutnya hanya menyisakan temuan yang sama (tidak ada kemajuan), putaran berhenti dan
  hasil dikirim dengan catatan.
- D. Pemeriksa sitasi mengabaikan kata umum bahasa Indonesia ("sedangkan", "menurut", "oleh", dan sejenisnya) sebagai
  nama penulis.
- E. Aturan mutu skripsi (diambil dari panduan penulisan skripsi kiriman pemilik, 2026-11-30). Hanya aturan bab yang
  sedang ditulis yang dikirim ke penulis (±400–800 karakter per bab, bukan seluruh panduan):
  - Pendahuluan: alur latar belakang konteks → masalah → bukti → solusi terdahulu → gap → arah penelitian; tanpa
    pembuka klise ("seiring perkembangan zaman"); tanpa klaim mutlak "belum pernah diteliti"; tiap rumusan masalah
    punya tujuan yang sepadan; batasan (sengaja) dibedakan dari keterbatasan (kendala).
  - Tinjauan pustaka: penelitian terdahulu disintesis (persamaan, perbedaan, keterbatasan), bukan ringkasan satu per
    satu; landasan teori hanya konsep yang dipakai; kerangka pemikiran adalah alur logika penelitian, bukan flowchart
    program.
  - Metode: jenis/desain penelitian dibedakan dari metode pengembangan (Waterfall/Prototyping bukan metode penelitian);
    alat dan bahan dengan versi; metrik/pengujian harus sesuai tujuan (black-box tidak membuktikan performa atau
    kemudahan penggunaan).
  - Hasil dan pembahasan: hasil dipisah dari interpretasi; hasil uji yang belum dilakukan tidak boleh ditulis seolah
    sudah (proposal ≠ skripsi final).
  - Penutup: kesimpulan hanya menjawab rumusan masalah dari hasil yang ada; saran spesifik dari keterbatasan.
  - Auditor akhir ditambah satu pemeriksaan keselarasan: setiap rumusan masalah punya tujuan, metode, bagian hasil, dan
    butir kesimpulan yang sepadan.
  - Tidak diambil: format halaman (sudah ada di templat kampus), materi statistik/ML/SUS, roadmap belajar.
- Perkiraan: putaran perbaikan (±53% biaya laporan Pustasi, ±$1,5–2,5) tidak lagi terbuang; jumlah `[ISI DATA]` turun
  karena data dari kode sampai ke penulis.
- Uji offline usulan A memakai ZIP Pustasi (bila pemilik mengirim): cek file mana yang terpilih per bab tanpa API.
- Diagram (5 dari 8 tidak jadi): menunggu baris log job "Diagram … tidak jadi dibuat: …".

**Dikerjakan (disetujui pemilik 2026-11-30, "oke mulai eksekusi"):**
- A `generate-report.ts` `selectSourceMaterial` (diekspor): bahan kode dipecah per `[File: …]`, potongan di batas baris,
  prioritas file menurut jenis bab dari judul (`chapterKind`, `codeFilePriority`), maks. 6 potongan per file, boleh
  mengisi seluruh jatah 16.000; potongan digabung per file dengan label path dan urutan asli. Bahan non-kode tetap
  aturan lama (maks. 4 potongan per sumber). Bab yang ditulis per bagian memakai judul sub-bab untuk memilih bahan.
- B `withYearSuffixes` di `compactProject`: referensi APA/Harvard dengan nama penulis pertama dan tahun sama diberi
  2026a/2026b (urut judul), juga di entri sitasi siap pakai. IEEE/Vancouver tidak diubah. `citationKey` kini menerima
  tipe struktural.
- C `auditChapter`: bila ada `temuanAuditor` (mode lengkap), payload membawa `sumber` dari `selectSourceMaterial` dan
  prompt meminta mengganti `[ISI DATA]` yang datanya ada di sumber. Audit bab biasa tidak membawa bahan (awal prompt
  tetap sama untuk cache). `final-review.ts` `madeProgress`: putaran perbaikan berikutnya dihentikan bila bobot masalah
  penahan tidak turun, jumlah `[ISI DATA]` tidak berkurang, dan tidak ada temuan otomatis yang hilang
  (`report-jobs.ts` `runReviewStep`, log "perbaikan putaran sebelumnya tidak mengurangi masalah, putaran dihentikan").
- D `authorYearCitations`: kata umum (sedangkan, menurut, pada, nama bulan, dsb.) dan kata berhuruf kecil di awal
  tidak dianggap nama penulis.
- E `chapterQualityRules` (diekspor): aturan per jenis bab (pendahuluan, tinjauan, metode, hasil, penutup), dikirim
  hanya untuk bab yang ditulis dan hanya di laporan penuh. Auditor akhir butir 7 "Keselarasan" (rumusan masalah →
  tujuan → metode → hasil → kesimpulan; hasil uji yang belum dilakukan tidak ditulis seolah sudah) untuk laporan penuh.
- **Uji offline ZIP Pustasi** (extractor aplikasi, tanpa API; skrip di folder sementara di luar repo): bahan per bab
  naik dari ±4.400–5.600 karakter (4 potongan, bab Metode hanya struktur folder) menjadi ±16.800–17.500 karakter.
  Bab Metode kini menerima semua migrasi SQL, `models.dart`, `pustasi_repository.dart`, `pubspec.yaml`; bab Hasil
  menerima layar fitur (`books_screens`, `community_screens`, `meetup_screens`, `auth_screen`, …) dan repository.
  Catatan: dokumen `catatan_teknis/*.md` (STATUS_FITUR, ACCEPTANCE_TESTS, dll.) tidak ikut terbaca oleh extractor ZIP
  (batas 110.000 karakter habis oleh kode lebih dulu karena prioritas `.md` rendah); belum diubah.
- Biaya: input bab naik ±3.700 token per panggilan (±$0,015–0,024); putaran perbaikan tanpa kemajuan tidak lagi dibayar.
- Tes: `scripts/report-material-fix.test.ts` (7 tes). Tanpa API sungguhan.- Hasil: `tsc` bersih, eslint bersih, 391/391 tes lulus (satu tes lama `report-citations` disesuaikan: sitasi tanpa
  akhiran kini memberi saran "pakai 2026a/2026b"). Menunggu persetujuan commit.

## 33. Audit sistem dan UI Presentasi (permintaan pemilik 2026-11-30; P1–P3 DIKERJAKAN di bagian 35, P4–P6 RANCANGAN)

**Keluhan pemilik:** tampilan lama masih muncul, sering gagal ("Layanan AI belum dapat menyelesaikan permintaan"),
animasi belum pasti berfungsi, UI kurang rapi, sebagian fitur tidak berfungsi penuh atau tidak berguna, contoh
tampilan hanya sampul, ingin alur pilih template dulu atau rekomendasi AI, dan bisa ganti template setelah jadi.

**Temuan dari kode (dibaca, tidak diubah):**
1. **Tampilan lama.** Proyek baru dibuat dengan `createStarterDeck("editorial")` (`repository.ts:58`, juga
   `createPresentationFromReport`): 5 slide demo "Membaca ruang, merawat kota" dengan renderer lama (`layoutSlide`,
   tanpa `design.kit`). Itu yang terlihat di Edit slide, di filmstrip, dan bisa ikut diunduh sebagai PPTX.
2. **Kontrol yang tidak berpengaruh pada template baru.** Semua template sekarang memakai renderer kit (`kits.ts`),
   yang tidak membaca `slide.visual` (motif, latar) maupun `deck.artDirection`. Jadi di tab Tampilan, "Gaya visual
   presentasi", "Konsep visual", "Elemen ilustratif", dan "Latar belakang" (`VisualControls.tsx`) tidak mengubah apa
   pun. Pilihan "Komposisi" (`PresentationWorkspace.tsx:329`) hanya berisi 5 layout lama, padahal AI memakai 12 layout
   baru (cover, agenda, stats, process, compare, figure, …), sehingga nilainya salah tampil.
3. **Contoh tampilan hanya sampul.** `TemplatePicker` merender satu slide `cover` per template
   (`PresentationPlanPanel.tsx:30-36`). Tidak ada pratinjau halaman isi.
4. **Ganti template.** Bisa lewat tab Tampilan (tombol nama template mengganti `deck.design` tanpa biaya AI), tetapi
   tanpa gambar pratinjau, tersembunyi, dan nonaktif bila ada slide terkunci. Pemilih bergambar hanya muncul di proyek
   baru.
5. **Sering gagal.** Pesan berasal dari `engine.ts classifyAiFailure`: tiga gangguan AI berturut-turut (batas waktu,
   HTTP 5xx, koneksi). Dugaan kuat: satu langkah model dibatasi `min(90 dtk, sisa segmen − 5 dtk)` dan segmen 95 dtk;
   langkah menulis 3–4 slide dengan Claude bisa melewati batas itu, dan prefix tiap langkah besar (tools ±15 ribu
   karakter termasuk `commit_deck` 6 ribu yang tidak dipakai di chat, system ±10 ribu, deck sampai 100 ribu).
   Audit deck di dalam `finishDeck` memakai sampai 60 dtk dari segmen yang sama. **Perlu data untuk memastikan**:
   baris `ai_usage` `agent:presentasi` dengan `ok=false` dan event run yang gagal (`agent_runs.events`, perlu izin).
   `engine.ts` hanya boleh dibaca; perbaikan di sana perlu izin pemilik.
6. **Status membingungkan.** Saat audit/segmen berikutnya, kartu progres menulis "Antre, melanjutkan…" sehingga tampak
   macet; banner error merah tetap tampil dengan tombol "Muat ulang hasil" walau tidak ada hasil baru.
7. **Animasi.** Rencana animasi (`motion.ts`) dipakai sama untuk tayangan web dan PPTX (`export-pptx.ts` menulis
   `p:transition` dan `p:timing`), dan renderer kit memberi tanda `build` pada judul, isi, gambar, dan dekorasi. Ada
   tes `presentation-motion.test.ts`. Belum pernah diverifikasi di PowerPoint asli dalam sesi ini. Pilihan "Animasi
   slide ini" per slide ada di bagian lanjutan yang tersembunyi.
8. **Fitur yang tidak dipakai UI:** route `generate`, `import-report`, `brief` (`/api/presentasi/brief`) tidak
   dipanggil dari UI; `COMMIT_TOOL` ikut dikirim di setiap langkah chat walau ditolak di chat.

**Usulan (menunggu persetujuan, dikerjakan bertahap):**
- P1 Galeri template penuh: setiap template punya deck contoh ±10 halaman (sampul, agenda, bagian, poin, foto,
  statistik, proses, perbandingan, kutipan, penutup) dari satu deck contoh yang sama, dirender dengan kit masing-masing;
  dibuka sebagai modal pratinjau (geser per halaman) dengan tombol "Pakai template ini". Tanpa biaya AI.
- P2 Alur: langkah awal "Pilih template" atau "Biarkan AI memilih"; setelah deck jadi, tombol "Ganti template" di
  toolbar membuka galeri yang sama dan menerapkan ke seluruh deck (isi tetap, tanpa AI). Slide terkunci tetap
  mengikuti template baru atau diberi konfirmasi.
- P3 Buang tampilan lama: proyek baru tanpa deck demo (editor menampilkan keadaan kosong "Belum ada slide"), Unduh
  dan Edit slide nonaktif sampai ada deck; kontrol yang tidak berpengaruh pada template kit disembunyikan; pilihan
  Komposisi memakai 12 layout baru.
- P4 Keandalan: pastikan penyebab gagal dari data (query di bawah), lalu perbaiki. Kandidat: buang `commit_deck` dari
  tools chat, kecilkan blok deck di status, tulis 2 slide per langkah, audit deck di segmen sendiri, dan (bila
  pemilik mengizinkan perubahan `engine.ts`) batas waktu langkah tidak dipotong sisa segmen.
- P5 Status dan pesan: label progres yang jelas ("Auditor memeriksa slide…"), banner error dengan penyebab ringkas dan
  tombol "Coba lagi" yang melanjutkan run, bukan "Muat ulang hasil".
- P6 Animasi: uji ekspor PPTX tiap preset (tes otomatis untuk XML) dan pemilik membuka di PowerPoint; pilihan animasi
  dipindah ke tempat yang terlihat.

**Data yang diminta dari pemilik untuk P4:**
`SELECT created_at, step, run_id, input_tokens, output_tokens, ok FROM ai_usage WHERE operation LIKE 'agent:presentasi%' AND created_at > '2026-11-30 13:00' ORDER BY created_at;`
dan (bila diizinkan) `SELECT id, status, error, step_count, events FROM agent_runs WHERE kind = 'presentasi' AND created_at > '2026-11-30 13:00' ORDER BY created_at;`

## 34. Perbaikan gagal Presentasi dan bacaan ZIP utuh untuk Laporan (2026-11-30, DIKERJAKAN, ikut commit bagian 32)

**Data pemilik (ai_usage + agent_runs, 2026-11-30 13:43–14:10 UTC):**
- Semua panggilan AI `ok=true`; tidak ada gangguan provider sungguhan. Dua run gagal berakhir dengan tiga "Gangguan AI
  (koneksi layanan)" dalam ±3 milidetik, tanpa panggilan ke provider.
- Run kedua mencatat penyebabnya: finishDeck gagal dengan Zod `unrecognized_keys: deckAuditNote, deckAuditRound`.
- **Akar masalah:** `saveDeckAuditRound` menulis `deckAuditRound`/`deckAuditNote` ke meta run, tetapi
  `parseRunOperation` (`repository.ts`) tidak membuangnya, dan `chatTurnSchema` strict. Setelah audit pertama meminta
  perbaikan, segmen berikutnya gagal membuat system prompt (`assistant.ts` memanggil `parseRunOperation`), engine
  menganggapnya gangguan AI, dan run gagal. Setiap deck yang ditolak auditor sekali pasti gagal di akhir.
- Temuan kedua: setelah auditor menolak, AI langsung memanggil finishDeck lagi tanpa menulis ulang slide (3 dtk), jadi
  dua putaran audit (±25 dtk dan biaya) dibayar untuk draft yang sama.

**Perubahan:**
1. `parseRunOperation` membuang `deckAuditRound`, `deckAuditNote`, `deckAuditHash`, `deckAuditReminded`. Kunci lain
   tetap ditolak.
2. `readDeckAuditRound` mengembalikan `unchanged` (hash draft = hash saat audit terakhir, `deckDraftHash`). finishDeck
   untuk draft yang belum diubah tidak memanggil auditor: sekali diingatkan untuk memperbaiki dengan writeSlides,
   panggilan berikutnya diserahkan dengan catatan audit terakhir. Catatan yang disimpan kini catatan lengkap
   (`deckAuditNote(verdict)`), bukan hanya ringkasan.
3. Bacaan ZIP utuh untuk Laporan: `extractZip` punya opsi `maxZipFiles` dan `docsFirst`; `readFullCodeMaterial`
   (`material-tools.ts`) membaca ulang ZIP asli (dokumentasi dulu, s.d. 400 file × 40.000, total 800.000 karakter) saat
   `buildProjectPayload`. Unggahan awal tetap 110.000 (tidak mengubah ukuran permintaan). Penulis bab tetap menerima
   ±16.000 karakter paling relevan per bab, kini dipilih dari seluruh proyek; maks. potongan per file kode 6 → 4 agar
   lebih banyak file masuk. Dokumen uji/status mendapat prioritas di bab hasil.
- Uji offline ZIP Pustasi: pembacaan utuh 367.258 karakter, 48 dari 48 file teks, tidak terpotong; 11 dokumen
  `catatan_teknis`/README kini terbaca. Bab Pendahuluan/Penutup mendapat dokumen proyek; bab Metode mendapat
  BLUEPRINT + semua migrasi SQL + `models.dart` + repository; bab Hasil mendapat ACCEPTANCE_TESTS, STATIC_AUDIT,
  STATUS_FITUR, dan layar fitur (layar per fitur lain masuk saat bab ditulis per sub-bab dengan judul fiturnya).
- Catatan: `engine.ts` menamai error non-AI (mis. Zod) sebagai "koneksi layanan"; tidak diubah (file hanya boleh
  dibaca). Usulan: bedakan error aplikasi dari error provider agar diagnosis lebih cepat.
- Tes: `scripts/presentation-run-meta.test.ts` (3 tes), tambahan di `scripts/report-material-fix.test.ts` (ZIP utuh).

## 35. Presentasi: galeri template penuh, ganti template, buang tampilan lama, gambar dari dokumen (2026-11-30, DIKERJAKAN, belum di-commit, branch `feat/presentasi-template-alur`)

**Permintaan pemilik:** kerjakan P1–P3 bagian 33, ditambah: AI PPT harus bisa memasukkan gambar dari dokumen,
berkas, atau laporan pengguna (activity diagram, flowchart, dll.) ke slide bila pengguna mau, wajib ditanyakan dulu,
dan dipasang rapi serta sesuai.

**P1 Galeri template penuh (tanpa biaya AI)**
- `src/lib/presentation/sample-deck.ts`: satu deck contoh 12 halaman (sampul, agenda, pembatas bagian, poin, foto,
  kartu, tahapan, angka, perbandingan, gambar/diagram, kutipan, penutup), dirender dengan setiap template.
  `applyTemplate` mengganti `deck.design` saja (seed, institusi, logo tetap; isi, urutan, gambar, posisi tetap).
- `TemplateGallery.tsx`: jendela galeri. Kiri daftar template (Rapi dan formal / Estetik dan kreatif), kanan pratinjau
  besar per halaman (panah, tombol keyboard kiri/kanan, strip semua halaman). Setelah deck jadi, pratinjau bisa memakai
  "Slide Anda" atau "Contoh isi".

**P2 Alur**
- Proyek baru: panel kanan "Pilih tampilan" berisi sampul tiap template; klik membuka galeri, "Pakai template ini"
  mengirim "Tampilan: <nama>" ke chat (cara lama, AI tetap memegang konteks). Tombol "Biarkan AI memilih" tanpa
  biaya AI. Template pilihan ditampilkan.
- Setelah deck jadi: tombol "Template" di toolbar, "Ganti template" di panel slide dan tab Tampilan. Penggantian
  langsung disimpan bila tidak ada perubahan lain (versi lama di tab Versi). Slide terkunci diberi konfirmasi.
- `commitPresentationRun`: desain dari rencana AI hanya diterapkan bila rencana ditulis run yang sama
  (`plan.runId`, baru) atau proyek masih baru. Sebelumnya setiap revisi chat menerapkan ulang template rencana lama
  dan seed acak, sehingga template yang diganti pengguna akan kembali dan dekorasi berubah tiap revisi.

**P3 Buang tampilan lama**
- Proyek baru (`createPresentation`, `createPresentationFromReport`) memakai `blankDeck`: satu sampul dengan template
  Seminar Minimal, bukan 5 slide demo renderer lama. Editor proyek baru menampilkan "Belum ada slide"; Tayangkan,
  Template, dan Unduh PPTX nonaktif sampai AI menghasilkan deck. Proyek lama yang masih berisi demo ikut tersembunyi
  (kondisi sama: revisi 1 tanpa riwayat).
- `VisualControls`: gaya visual, konsep, motif, dan latar disembunyikan untuk deck bertemplate (tidak dibaca renderer
  kit). Tersisa animasi per slide dan gambar AI.
- Komposisi: deck bertemplate memakai 12 komposisi baru dengan label Indonesia; layout lama ditampilkan sebagai
  padanannya. "Variasi tata letak lain" diganti nama "Acak ulang dekorasi" (yang diubah memang dekorasi).

**Gambar dari dokumen/laporan ke slide**
- Ekstraksi (`material-images.ts`): DOCX/PPTX/PDF dan kini ZIP; sampai 12 gambar per dokumen (sebelumnya 6), PDF
  dipindai 20 halaman (sebelumnya 2). Keterangan DOCX ("Gambar 3.2 Activity Diagram Login") dibaca dari paragraf di
  sekitar gambar dan menjadi judul gambar. ZIP: ikon/aset build dilewati, nama file diagram/tangkapan layar
  didahulukan. Gambar kecil (ikon, garis) dilewati. Dari Laporan: sampai 3 dokumen bahan (termasuk ZIP), 8 gambar
  per dokumen, ditambah diagram laporan yang disetujui.
- Wajib tanya: status chat memisahkan "Gambar dari dokumen" (tanpa logo) dan menandai "BELUM DITANYAKAN".
  `setPlan` ditolak bila ada gambar dokumen tetapi `figures` belum diisi; `figures` = fileId yang disetujui
  (maks. 10, `[]` bila menolak). Jawaban berlaku untuk giliran berikutnya.
- Saat AI bertanya, chat menampilkan gambar-gambar itu sebagai pilihan bergambar (centang lalu "Masukkan N gambar
  terpilih", "Masukkan semua", "Tanpa gambar dokumen").
- Pasti masuk: `finishDraftDeck` menambahkan slide figure sebelum penutup untuk gambar yang disetujui tetapi belum
  dipasang AI (patuh batas 20 slide dan 12 aset gambar; yang tidak muat dilaporkan ke AI).
- Rapi: gambar dokumen selalu `cutout` (tampil utuh, tidak dipotong bingkai foto, tidak jadi latar samar).
  Komposisi figure tanpa penjelasan samping memakai lebar penuh (diagram besar).
- Manual: panel "Gambar dari bahan" di Chat AI (status dipakai di slide berapa) dan tombol "Gambar dari bahan" di Edit
  slide (dipasang di slide ini bila komposisinya menampilkan gambar, selain itu jadi slide baru setelahnya).

**Tes:** `scripts/presentation-templates.test.ts` (8 tes, termasuk keterangan DOCX dari JSZip, gerbang setPlan,
penambahan slide gambar, template pengguna tidak dikembalikan); `presentation-canvas.test.ts` diperbarui (proyek
baru tanpa slide demo). Tanpa panggilan API sungguhan.

**Belum dikerjakan (perlu persetujuan):** P4 keandalan (buang `commit_deck` dari tools chat, dll.), P5 pesan error
dan "Coba lagi", P6 uji animasi per preset di PowerPoint.

## 36. Diagram (`/uml-builder`): audit, chat AI, dan keterbacaan saat dicetak (permintaan 2026-12-01; U1 DIKERJAKAN 2026-12-02, U3 DIKERJAKAN 2026-12-04, U2 DIKERJAKAN 2026-12-04)

**Permintaan pemilik:**
- AI pembuat diagram sering gagal dan notifikasinya tidak menjelaskan masalah yang sebenarnya.
- Ubah menjadi chat penuh seperti Laporan: bisa saling membalas, AI menjelaskan masalahnya, mudah revisi bolak-balik.
- Lebih sederhana: bisa memasukkan referensi (gambar) atau kode; bisa membuat satu diagram sesuai prompt atau banyak
  diagram sekaligus bila pengguna memasukkan kode lengkap; AI mengirim rencana daftar diagram dulu.
- Audit apakah semua fitur diagram berjalan.
- Diagram harus tetap jelas saat masuk laporan dan dicetak (tidak bisa di-zoom): teks di dalam kotak lebih besar,
  ruang kosong sedikit, padat tetapi enak dilihat. Diagram yang terlalu besar/panjang boleh dibagi menjadi 2 gambar
  (atau lebih) asalkan rapi dan jelas.

### 36.1 Hasil audit (kode dibaca, tidak diubah)

Cara audit: membaca `pipeline.ts`, `diagram-guard.ts`, `theme.ts`, `render-svg.ts`, route `generate-uml` dan
`analyze-uml-image`, `uml-builder/page.tsx`, ekspor DOCX; menjalankan tes UML (31/31 lulus); mengukur ukuran cetak
diagram contoh secara offline (skrip sementara di luar repo, tanpa API). Belum diuji di browser dengan login dan AI
sungguhan (kunci AI hanya ada di server).

**A. Penyebab gagal generate yang ditemukan**
1. **Pesan gagal umum.** Jawaban AI yang bukan JSON utuh (mis. terpotong) membuat `JSON.parse` melempar error, lalu
   `errorToResult` hanya menulis "Gagal menghasilkan diagram. Coba lagi atau gunakan mode tanya dulu." Penyebab asli
   (terpotong, tidak terbaca, ditolak provider) hanya ada di log server. `finish_reason` tidak diperiksa.
2. **Batas jumlah elemen memotong diagram diam-diam.** Flowchart/activity dipotong 18 langkah di `normalizeSpec`
   lalu 16 langkah di `specToDiagram` (angkanya berbeda); use case 10, sequence 12 pesan, struktural 18 elemen.
   Langkah yang terpotong masih dirujuk langkah lain, sehingga validasi gagal ("belum punya next yang valid", "tidak
   terhubung dari start"), lalu panggilan perbaikan, lalu sering berakhir "belum lolos pemeriksaan kualitas".
   Diagram dari kode lengkap hampir pasti melewati batas ini.
3. **Tipe diagram salah tebak.** `inferDiagramTypeFromPrompt` mengalahkan pilihan dropdown dan memeriksa kata
   berurutan: kata `component`, `state`, `deployment` di mana saja (umum di kode atau kalimat biasa) mengubah tipe;
   "activity diagram dari use case login" menjadi use case karena use case diperiksa lebih dulu.
4. **Prompt maksimal 6.000 karakter.** Kode tidak bisa ditempel; tidak ada unggah file kode/ZIP/dokumen.
5. **Batas waktu.** Satu permintaan dibatasi 95 dtk (model utama 55 dtk, lalu model cepat). Diagram besar dengan
   output s.d. 6.000 token mudah melewatinya; tidak ada cara melanjutkan.
6. **Analisis gambar referensi.** Model vision (`AI_MODEL_REVIEW`) diberi `max_tokens` 900 dan batas 25 dtk.
   Claude di MindAku bisa menghabiskan batas kecil untuk thinking lalu mengembalikan isi kosong (bagian 14); cadangan
   otomatis di `client.ts` lalu memakai model cepat (deepseek) yang tidak menerima gambar, jadi gagal "Gagal
   menganalisis gambar UML." Klien menerima semua jenis gambar s.d. 8 MB, server hanya PNG/JPEG/WebP s.d. 5 MB.
7. **Pencatatan biaya.** Route `generate-uml` tidak memakai `gate.run`, sehingga pemakaian tercatat dengan nama
   operasi umum `authenticated-request` (kemungkinan besar inilah sebab "Diagram/UML tidak muncul di ai_usage",
   bagian 30).

**B. Fitur editor**
- Berjalan menurut kode dan tes: 9 jenis diagram, tambah elemen manual, hubungkan, rapikan, undo/redo, kosongkan,
  panel samping, kirim ke Laporan/Studio, render laporan memakai renderer yang sama (`render-svg.ts`).
- "Simpan Proyek" mengunduh JSON, tetapi **tidak ada tombol untuk membuka file itu lagi**.
- Diagram hanya di localStorage, **satu diagram per jenis** (activity kedua menimpa yang pertama), tidak tersinkron
  antarperangkat; judul dan lane tidak ikut tersimpan per jenis.
- Ekspor PNG memakai SVG editor (bukan renderer laporan): kotak potong hanya dari node sehingga lane, label garis, dan
  garis balik bisa terpotong; lebar minimum 800 px menambah ruang kosong; potongan tiap 2.000 px bisa membelah kotak.
- Mode "Langsung Generate / Tanya Dulu" dan alur pertanyaan klarifikasi membingungkan (hasil gagal validasi pun
  diubah menjadi "pertanyaan" generik).
- AI belum bisa membuat `<<include>>`/`<<extend>>`, batas sistem pada use case, atau fork/join pada activity
  (hanya manual).

**C. Ukuran saat dicetak (area gambar A4 ±529 × 618 px, ukuran pt = px × skala × 0,75)**

| Contoh | Ukuran asli (px) | Skala | Teks kotak saat dicetak |
|---|---|---|---|
| Flowchart 8 langkah | 548 × 1220 | 0,51 | ±8 pt |
| Flowchart 16 langkah | 568 × 2596 | 0,24 | **±3,6 pt** |
| Activity 2 lane, 10 langkah | 708 × 1346 | 0,46 | ±8,6 pt |
| Activity 3 lane, 16 langkah | 1036 × 2110 | 0,29 | **±5,5 pt** |
| Sequence 6 peserta, 12 pesan | 910 × 776 | 0,58 | label pesan 15 px → **±6,5 pt** |
| Use case 4 aktor, 10 use case | 750 × 1612 | 0,38 | ±4,9–7,3 pt |
| Class 18 elemen | 1197 × 952 | 0,44 | ±7,5 pt |
| ERD 14 entitas | 1100 × 924 | 0,48 | ±8,1 pt |

Kesimpulan: font di kanvas sudah besar (24–26 px), tetapi diagram tumbuh memanjang ke bawah dalam satu kolom
sempit, sehingga Word mengecilkannya. Diagram sedang pun sudah di bawah 9 pt; diagram besar tidak terbaca.
Ruang kosong terbesar ada di kiri-kanan diagram tinggi dan di jarak antarbaris.

### 36.2 Usulan (menunggu persetujuan pemilik)

**U1. Perbaikan cepat (tanpa mengubah tampilan besar)**
1. Pesan gagal yang spesifik: bedakan "jawaban AI terpotong", "jawaban tidak terbaca", "waktu habis", "layanan AI
   penuh", "diagram melanggar aturan: <daftar masalah dalam bahasa biasa>". Periksa `finish_reason`; JSON terpotong
   diselamatkan bila bagian yang lengkap cukup.
2. Tidak ada pemotongan diam-diam: bila elemen melebihi batas, sistem memecah menjadi beberapa diagram (U3) atau
   memberi tahu pengguna, bukan membuang langkah.
3. Tebak tipe hanya dari frasa jelas ("component diagram", "diagram komponen", dst.); bila ada dua tipe disebut,
   pakai yang pertama muncul di kalimat; kode yang ditempel tidak ikut ditebak.
4. Analisis gambar: `max_tokens` cukup untuk model vision, batas waktu lebih longgar, tanpa cadangan ke model yang
   tidak menerima gambar; batas jenis/ukuran file klien disamakan dengan server.
5. `generate-uml` dicatat dengan nama operasi sendiri di `ai_usage`.

**U2. Chat AI Diagram (pengganti modal "AI UML Assistant")**
- Tata letak seperti Laporan: panel chat di kiri, kanvas di kanan dengan tab per diagram dalam satu proyek
  ("Use Case Sistem", "Activity Login", "ERD", ...). Editor manual tetap ada untuk koreksi kecil.
- Satu kotak input + tombol lampiran: gambar referensi (PNG/JPG/WebP), file kode atau ZIP proyek, dokumen
  DOCX/PDF, atau teks/kode yang ditempel. Pembaca bahan memakai ekstraktor yang sudah ada di Laporan (ZIP utuh,
  dokumentasi dulu).
- Alur:
  - Permintaan satu diagram ("buat activity login") → langsung dibuat.
  - Bahan besar atau permintaan banyak diagram → AI mengirim **kartu rencana**: daftar diagram (jenis, judul, cakupan,
    file sumber). Pengguna mencentang/mengubah lewat chat, lalu AI membuat satu per satu dengan progres per diagram.
    Satu diagram gagal tidak menghentikan yang lain; penyebabnya ditulis di chat dan ada tombol "Coba lagi".
  - Revisi lewat chat ("tambah lupa password di activity login") → AI mengubah diagram itu saja (menerima isi diagram
    saat ini), versi lama bisa dipulihkan.
  - AI boleh bertanya bila memang perlu; mode "Langsung/Tanya Dulu" dihapus.
- Teknis: memakai mesin `agent_runs` yang sama dengan Presentasi (berjalan per segmen, jadi tidak terkena batas
  95 dtk), tool `readMaterial`, `proposePlan`, `writeDiagram` (spec satu diagram, divalidasi sistem; kesalahan
  dikembalikan ke AI untuk diperbaiki dan dijelaskan ke pengguna), `askUser`. Proyek dan riwayat chat disimpan di
  tabel `projects` (metadata), seperti Presentasi, **tanpa tabel baru**. `engine.ts` hanya dipakai, tidak diubah.
- Diagram lama di localStorage dipindahkan sekali ke proyek baru; "Simpan Proyek" diganti simpan otomatis di server.
- Tambahan simbol yang bisa dibuat AI: `<<include>>`/`<<extend>>` dan batas sistem (use case), fork/join (activity).

**U3. Aturan cetak (berlaku untuk kanvas, ekspor PNG, DOCX Laporan, dan gambar di Presentasi)**
- Ukuran teks minimum saat dicetak: label kotak ≥ 10 pt, label garis/pesan ≥ 9 pt (usulan angka, bisa diubah).
- Padat: jarak antarbaris dan ruang dalam kotak dikurangi; teks label sequence dan kardinalitas dibesarkan
  (15 → 18 px); tata letak mengikuti bentuk halaman A4 (lebih lebar, tidak satu kolom panjang), mis. use case dua
  kolom, flowchart tanpa lane dengan cabang di samping.
- Bila setelah dipadatkan teks masih di bawah batas minimum, diagram **dipecah otomatis** menjadi beberapa gambar:
  - Flowchart/activity: dipotong di antara baris (tidak membelah kotak), garis yang terputus diberi konektor bulat
    berhuruf (A, B, ...) sesuai notasi standar; lane diulang di setiap bagian.
  - Sequence: dipotong per kelompok pesan, kepala peserta diulang di setiap bagian.
  - Use case/class/ERD/komponen: dipecah per kelompok elemen yang saling terhubung; elemen penghubung ditampilkan
    di kedua bagian.
  - Keterangan: "Gambar 3.2 Activity Diagram Login (bagian 1 dari 2)", "(lanjutan)".
- Pada bahan kode besar, AI sudah merencanakan diagram per modul sejak awal (lebih baik secara akademik), sehingga
  pemecahan otomatis hanya cadangan.
- Kanvas punya "Pratinjau cetak A4": menampilkan diagram dalam ukuran cetak sebenarnya dan peringatan bila akan
  dipecah.

**Urutan usulan:** U1 → U3 → U2 (U1 dan U3 langsung memperbaiki Laporan juga; U2 paling besar).

**Perkiraan biaya U2:** per pesan chat ditambah prompt sistem dan definisi tool (sebagian terbaca dari cache).
Proyek 6 diagram dari ZIP kode diperkirakan beberapa ratus rupiah s.d. ±Rp1.000 (Claude Sonnet, kurs K3); angka
pasti dicek dari `ai_usage` setelah uji.

**Pertanyaan untuk pemilik:**
1. Setuju urutan U1 → U3 → U2?
2. Batas minimum cetak 10 pt (kotak) dan 9 pt (garis) sudah cukup?
3. Diagram besar: pecah otomatis dengan konektor (A, B) **dan** AI merencanakan per modul, atau salah satu saja?

### 36.3 Contoh cetak untuk persetujuan (permintaan pemilik 2026-12-01, CONTOH SIAP, menunggu persetujuan untuk dikunci)

Pemilik meminta contoh hasil semua jenis diagram dengan aturan yang direkomendasikan; bila disetujui, aturan dikunci.
Juga meminta pendapat soal pemecahan diagram besar.

**Cara membuat contoh (kode aplikasi tidak diubah):**
- Salinan modul `src/lib/uml` di `tmp/proto-cetak/uml` (tidak di-commit) diberi aturan cetak; `tmp/proto-cetak/gen.ts`
  membuat DOCX lewat `buildDocxDocument` dan `svgToPngServer` yang sama dengan ekspor Laporan (A4, margin 4-4-3-3).
- 15 contoh realistis sistem pengaduan kampus (`tmp/proto-cetak/specs.ts`): flowchart, activity, use case, sequence,
  class, ERD (sedang dan besar), state, component, deployment.
- Hasil: `tmp/contoh-cetak-diagram/contoh-diagram-lama.docx` (renderer sekarang, pembanding) dan
  `contoh-diagram-baru.docx` (usulan). PNG/SVG per gambar ada di folder yang sama.

**Isi prototipe aturan cetak:**
- Font: label garis 20 → 22 px, pesan sequence 15 → 20, label aktor 17 → 22, nama peserta sequence 16–20 → 22–24,
  kardinalitas 15 → 20, fragment 14 → 20, catatan 15 → 20, isi class/ERD 16 → 21, judul class 20 → 23, judul lane 22 → 24.
- Padat: jarak baris 36 → 28, ruang dalam kotak dikurangi, kotak tanpa lane lebih lebar (220 → 280; belah ketupat
  +60) agar label lebih sedikit baris; lebar lane menyesuaikan jumlah lane (total ±780 px); use case dua kolom sesuai
  sisi aktor; class/ERD memilih jumlah kolom yang paling cocok dengan bentuk halaman; nama camelCase boleh putus di
  huruf kapital (Pengaduan/Controller); label pesan sequence boleh 3 baris tanpa mengecil, jarak baris menyesuaikan.
- Rute garis class/ERD/komponen memilih jalur yang tidak menembus kotak lain (renderer sekarang sering menembus
  kotak dan menumpuk label dengan kardinalitas, terlihat di contoh lama).
- Pemeriksaan otomatis dari SVG: bila teks kotak < 10 pt atau teks garis < 9 pt, diagram dipecah (flowchart/activity
  per baris + konektor huruf A, B; sequence per kelompok pesan, nomor pesan berlanjut; use case per kelompok aktor;
  struktural per kelompok elemen, tetangga dari bagian lain tampil sebagai kotak nama saja).

**Temuan dari contoh (putaran sebelum penyesuaian terakhir):**
- Renderer sekarang: hanya 2 dari 15 contoh mencapai 9 pt; diagram besar 3,6–5,8 pt.
- Prototipe: sebagian besar contoh 10–20 pt; diagram besar dipecah 2–3 bagian.
- **Sequence 6 peserta tidak bisa mencapai 10 pt dengan memecah pesan** (masalahnya lebar, ±6–7 pt): ukuran cetak nama
  peserta hampir tidak bergantung ukuran font, hanya pada jumlah peserta dan panjang nama. Jalan keluarnya hanya
  (a) AI membatasi 4–5 peserta per sequence dan memecah per skenario sejak rencana, atau (b) halaman lanskap.
  Ini alasan rekomendasi memakai **keduanya**: rencana per modul oleh AI + pemecahan otomatis sebagai cadangan.

**Masukan pemilik 2026-12-02** (dari screenshot class diagram contoh): jangan berantakan dan saling menimpa; kerapian
nomor 1; alur jelas dari awal sampai selesai; bila perlu diaudit.

**Audit kerapian otomatis** (`tmp/proto-cetak/uml/scene.ts`, dijalankan pada setiap gambar yang dihasilkan):
kotak saling menimpa; garis menembus bentuk lain (dihitung dari bentuk sebenarnya: oval, belah ketupat, kotak);
garis melintasi figur/nama aktor; garis berimpit dengan garis lain; label atau kardinalitas menimpa kotak, label lain,
mata panah/belah ketupat, atau garis lain; ujung garis lepas dari kotak; patahan ujung terlalu pendek untuk panah.
Putaran pertama menemukan ±60 masalah pada 15 contoh; setelah perbaikan **0 masalah**.

**Perbaikan yang lahir dari audit (prototipe):**
- Label dan kardinalitas ditempatkan oleh penempat khusus: banyak kandidat posisi, label boleh dibungkus 2–3 baris,
  diulang dengan item bermasalah didahulukan.
- Rute garis class/ERD/komponen/state: titik sambung tersebar di sisi kotak, jalur memutar bila tertutup, garis
  berimpit dan "tangga" kecil dihindari, rute dipilih yang masih punya ruang untuk labelnya.
- Class/ERD/state: posisi elemen di grid dioptimalkan (elemen berelasi bertetangga, induk pewarisan di atas anak).
  Elemen dari bagian lain (diagram dipecah) digambar kotak nama bergaris putus.
- Flowchart/activity: jalur utama lurus di tengah, cabang ke samping; cabang ke lane lain berbentuk L; garis balik
  memilih sisi yang tidak menabrak; label Ya/Tidak tepat di samping garisnya.
- Use case: oval satu kolom sama lebar, garis tanpa mata panah (notasi UML), aktor yang berbagi use case ditaruh di
  sisi berlawanan, use case dikelompokkan per aktor, aktor digeser agar garis tidak mencoret namanya.

**Hasil akhir** (`tmp/contoh-cetak-diagram/contoh-diagram-baru.docx`, 24 gambar dari 15 contoh, audit 0 masalah):
teks kotak 10–20 pt, teks garis ≥ 9 pt, kecuali sequence 6 peserta (6–7 pt, dicatat di dokumen). Diagram besar
dipecah 2–3 bagian. Kode aplikasi belum diubah; folder `tmp/` tidak untuk di-commit.

**Belum sempurna / perlu keputusan pemilik:**
- Sequence 6 peserta: memecah pesan tidak menolong karena masalahnya lebar. Rekomendasi: AI membatasi 4–5 peserta per
  sequence dan memecah per skenario sejak rencana (sesuai rekomendasi "keduanya" untuk diagram besar).
- Class/ERD dengan satu elemen pusat (mis. Pengaduan berelasi ke 9 elemen) tetap padat walau tidak saling menimpa.
- Nama metode panjang dengan koma di label sequence kadang terpotong kurang rapi ("(data" / ", foto)").

### 36.4 Persetujuan dan langkah berikutnya (2026-12-02)

Pemilik: "oke bisa eksekusi tapi compact dulu" → aturan cetak dikunci (K32), implementasi dimulai setelah sesi dipadatkan.

**Catatan serah terima untuk implementasi (baca sebelum mulai):**
- Prototipe lengkap ada di `tmp/proto-cetak/` (tidak di-commit, `tmp/` belum ada di `.gitignore`):
  - `uml/` = salinan `src/lib/uml/*.ts` + `src/lib/types/diagram.ts` (`diagram-types.ts`) dengan import relatif.
    Perubahan dibanding `src/lib/uml` bisa dilihat dengan `diff` per file. File baru: `uml/scene.ts` (penempat label +
    audit), `uml/print.ts` (cek ukuran cetak + pemecahan diagram).
  - `specs.ts` 15 contoh, `gen.ts` pembuat DOCX (`npx tsx tmp/proto-cetak/gen.ts baru|lama`), log `last-run.txt`.
- Hal di prototipe yang **sengaja diretas** dan harus dibuat rapi saat dipindah ke `src/`:
  - `theme.ts` `setLaneWidth` (lebar lane global yang diubah sementara) → jadikan parameter layout.
  - `print.ts` `auditBySvg` (peta global SVG → audit) → kembalikan hasil audit bersama SVG.
  - Batas jumlah elemen di `pipeline.ts`/`sequence.ts` sudah dibuang di prototipe; validasi di `diagram-guard.ts` dan
    `structure.ts` (`> 18`, `> 12`, `> 6`) masih ada dan harus disesuaikan dengan pemecahan otomatis (U1 butir 2).
  - `DiagramNode.ghost` dan tipe node `connector` baru: perlu ditangani juga oleh editor (`components/diagram/*`).
- Editor (`components/diagram/Node.tsx`, `Edge.tsx`, `DiagramCanvas.tsx`) memakai modul yang sama; setelah dipindah,
  label kini ditempatkan oleh `routeAll` (render-svg) sehingga editor juga harus memakai `routeAll`, bukan `routeEdge`
  per garis, agar tampilan editor = DOCX.
- Tes yang ada (`scripts/uml-quality.test.ts`, `uml-structure.test.ts`, `presentasi-uml-cost.test.ts`) harus tetap
  lulus atau disesuaikan dengan sengaja; tambahkan tes audit kerapian (0 masalah) untuk 15 contoh.
- Urutan kerja: **U1** (pesan gagal spesifik, tanpa pemotongan diam-diam, tebak tipe diagram, analisis gambar,
  operasi `ai_usage`) → **U3** (pindahkan prototipe cetak ke `src/lib/uml`, DOCX Laporan memakai gambar terpecah dan
  keterangan "bagian n dari m") → **U2** (chat AI Diagram). Commit per tahap di branch terpisah, minta persetujuan
  pemilik sebelum merge.

### 36.5 U1 dikerjakan (2026-12-02, branch `fix/uml-u1-error-dan-batas`, DIGABUNG ke main 2026-12-04 atas persetujuan pemilik)

**1. Pesan gagal spesifik** (`src/lib/uml/pipeline.ts`)
- `streamChat` membaca `finish_reason`. Jawaban dibaca lewat `parseModelSpec`: bila JSON tidak utuh, objek yang sudah
  lengkap diselamatkan lalu dilengkapi oleh panggilan perbaikan (perbaikan diberi tahu bahwa spec terpotong);
  pengguna mendapat catatan "jawaban AI pertama tidak utuh".
- `describeUmlFailure` membedakan: jawaban terpotong, tidak terbaca, kosong, waktu habis, layanan penuh (429),
  akses ditolak (401/403), permintaan ditolak (400/413/422), penyedia bermasalah (5xx), koneksi putus, batas biaya AI
  (pesan `AiBudgetError` diteruskan apa adanya; dulu terbaca "layanan AI penuh"). Payload membawa `errorCode`.
- Gagal pemeriksaan kualitas tidak lagi diubah menjadi pertanyaan generik: status 422, `errorCode: "quality"`, dan
  `problems` berisi daftar masalah dalam bahasa biasa. Bila panggilan perbaikan sendiri gagal, masalah asli tetap
  ditampilkan bersama sebab perbaikannya gagal.
- Editor (`uml-builder/page.tsx`) menampilkan daftar masalah di bawah pesan error. Job Laporan menulis 3 masalah
  pertama di pesan gagalnya.
- Batas output panggilan perbaikan 2.000 → 6.000 (sama dengan pembuatan). Perbaikan menulis ulang seluruh spec, jadi
  batas 2.000 membuat diagram besar pasti terpotong. Biaya hanya dari token yang benar-benar keluar.

**2. Tanpa pemotongan diam-diam** (`limits.ts` baru, `diagram-guard.ts`, `sequence.ts`, `structure.ts`, `pipeline.ts`)
- Semua `slice` jumlah elemen di `normalizeSpec`, `specToDiagram`, dan `sequenceToDiagram` dihapus (termasuk selisih
  18 vs 16 langkah). Batas tetap sama (18 langkah, 5 lane, 6 aktor, 10 use case, 6 peserta, 12 pesan, 18 elemen,
  36 relasi, 20 anggota) tetapi kini satu sumber (`UML_LIMITS`) dan pesannya menyebut jumlah sebenarnya, mis.
  "Langkah diagram alur berjumlah 24, batasnya 18 per diagram ... Ringkas ... atau pecah menjadi beberapa diagram".
- Prompt AI kini menyebut batas tiap tipe; perbaikan diminta meringkas bila melewati batas. Batas dinaikkan/diganti
  pemecahan otomatis di tahap U3.

**3. Tebak tipe diagram** (`inferDiagramTypeFromPrompt`)
- Hanya frasa jelas ("class diagram", "diagram kelas", "state machine", "ERD", "diagram komponen", ...); kata lepas
  `state`, `component`, `deployment`, `class`, `aktivitas` tidak lagi mengubah tipe. Sebutan singkat "use case",
  "sequence", "activity" dipakai hanya bila tidak ada frasa jelas.
- Bila dua tipe disebut, yang pertama muncul yang dipakai ("activity diagram dari use case login" → activity).
- Blok kode (```...```) dan baris yang tampak seperti kode diabaikan. Server menebak dari teks mentah (dulu dari
  teks yang barisnya sudah digabung). Job Laporan dan analisis gambar mengunci tipe (`diagramTypeLocked`).

**4. Analisis gambar referensi** (`analyze-uml-image/route.ts`, `src/lib/ai/client.ts`)
- Model vision: `max_tokens` 900 → 3.000, batas waktu 25 → 40 dtk; sisa waktu pipeline dihitung dari waktu yang
  sudah terpakai (dulu tetap 65 dtk).
- `client.ts` tidak lagi mencoba ulang permintaan bergambar dengan model cepat (deepseek tidak menerima gambar,
  sehingga dulu pasti gagal dan menutupi penyebab asli). Jawaban kosong/terpotong/tidak terbaca diberi pesan sendiri.
- Klien disamakan dengan server: hanya PNG/JPEG/WebP, maksimal 5 MB (dulu klien menerima semua gambar s.d. 8 MB).
  Pesan gagal tampil di kotak error (dulu tampil sebagai "pertanyaan klarifikasi").

**5. `ai_usage`**: route `generate-uml` dijalankan lewat `gate.run`, sehingga tercatat dengan operasi `generate-uml`
(dulu `authenticated-request`).

**Temuan tambahan yang ikut diperbaiki:** schema diagram struktural (class/ERD/state/component/deployment) dulu hanya
ada di prompt mode "Tanya Dulu". Mode langsung (bawaan, juga dipakai job Laporan) tidak memberi schema sama sekali,
sehingga AI menebak bentuk JSON dan sering gagal validasi. Sekarang schema struktural masuk di mode langsung.

**Tes:** `scripts/uml-u1.test.ts` baru (8 tes: tebak tipe, kode diabaikan, batas tanpa pemotongan, penyelamatan JSON
terpotong, kode gagal, pemetaan error provider/anggaran, schema struktural). Tes UML lama lulus (`uml-quality` 12,
`uml-structure` + `presentasi-uml-cost` 19; tes batas perbaikan disesuaikan ke 6.000). Seluruh tes `npm test` lulus
(412/412). `tsc --noEmit` bersih; eslint
pada file yang diubah hanya menyisakan 3 error lama di `page.tsx` (sudah ada di `main`).

**Belum diuji:** alur nyata di browser dengan login dan AI (kunci AI hanya di server). Perlu dicoba setelah deploy:
satu diagram besar (melewati batas), satu gambar referensi, dan satu class diagram mode langsung.

**Keputusan pemilik 2026-12-02 (setelah U1):** urutan tetap **U3 dulu, lalu U2** ("oke tapi compact dulu").
U1 belum di-merge/deploy; U3 dikerjakan di branch baru yang dipotong dari `fix/uml-u1-error-dan-batas`
(U3 memakai `limits.ts` dari U1). Status permintaan awal pemilik: chat AI, input kode/ZIP/dokumen, rencana diagram
dulu, dan banyak diagram sekaligus = U2 (belum); teks besar dan pemecahan gambar = U3 (belum masuk aplikasi).

### 36.6 U3 dikerjakan (2026-12-04, branch `feat/uml-u3-aturan-cetak` dari branch U1, DIGABUNG ke main 2026-12-04 atas persetujuan pemilik)

**1. Prototipe cetak masuk ke `src/lib/uml`** (digabung 3 arah dengan perubahan U1, tanpa membuang perbaikan U1)
- Tema cetak (font besar, tata letak padat), penempat label/kardinalitas dan audit kerapian (`scene.ts`), cek ukuran
  cetak dan pemecahan otomatis (`print.ts`), rute garis yang tidak menembus kotak, use case dua sisi, grid class/ERD.
- Tipe node baru `connector` (konektor huruf A, B pada diagram terpecah) dan `ghost` (elemen dari bagian lain).
- `specToDiagram` dipindah ke `spec-diagram.ts` (tanpa klien AI) agar aturan cetak bisa dipakai di browser;
  `pipeline.ts` tetap mengekspornya.

**2. Retasan prototipe dirapikan**
- `setLaneWidth` (variabel global) dihapus: lebar lane kini `laneWidthFor(jumlah lane)` (total ±780 px, maks. 420),
  dipakai sama oleh `specToDiagram` dan `autoLayoutDiagram`. `resolveLaneWidth` mengenali lebar lama 320 dan 420.
- `auditBySvg` (peta global) dihapus: setiap bagian cetak membawa `{ svg, label, audit }`.

**3. Dipakai di aplikasi**
- DOCX Laporan: diagram yang teksnya < 10 pt (kotak) / < 9 pt (garis) di A4 dipecah menjadi beberapa gambar; penanda
  gambar diganti satu per bagian dengan keterangan "(bagian n dari m)". Flowchart/activity dipotong di antara baris
  (tata letak pengguna dipertahankan); jenis lain disusun ulang dari isinya bila perlu dipecah.
- Ekspor PNG editor: memakai renderer laporan + aturan cetak (bingkai mencakup lane, garis, dan label; tanpa lebar
  minimum 800 px; tidak lagi memotong tiap 2.000 px yang bisa membelah kotak). Diagram besar diunduh per bagian.
- Editor: semua garis dirute sekaligus dengan `routeAll` (label tidak saling menimpa, sama dengan DOCX); konektor
  digambar oval; elemen ghost bergaris putus.
- Batas jumlah (`UML_LIMITS`) dinaikkan karena ada pemecahan otomatis: langkah 18 → 26, aktor 6 → 8, use case
  10 → 16, pesan sequence 12 → 20, elemen 18 → 26, relasi 36 → 52. Peserta sequence (6) dan lane (5) tetap karena
  masalahnya lebar gambar.

**Tes:** `scripts/uml-print.test.ts` baru (15 contoh realistis: audit kerapian 0 masalah dan teks ≥ 10/9 pt kecuali
sequence 6 peserta yang diberi catatan; flowchart sepanjang batas baru; diagram hasil edit; penanda DOCX per bagian).
Tiga tes lama disesuaikan dengan sengaja (aktor boleh di dua sisi, kardinalitas dicek lewat `routeAll`, tinggi kotak
dibulatkan). `npm test` 431/431 lulus, `tsc --noEmit` bersih, eslint hanya 3 error lama di `page.tsx`.

**Belum dikerjakan / belum diuji:**
- Belum dicoba di browser (perlu login): tampilan editor, unduh PNG, dan ekspor DOCX Laporan dengan diagram besar.
- "Pratinjau cetak A4" di kanvas belum dibuat; gambar diagram di Presentasi masih satu gambar utuh (slide, bukan A4).
- Rencana per modul oleh AI (sequence 4–5 peserta) ikut U2.

### 36.7 U2 dikerjakan (2026-12-04, branch `feat/uml-u2-chat-ai` dari branch U3, DIGABUNG ke main 2026-12-04 atas persetujuan pemilik)

Izin pemilik 2026-12-04: `engine.ts` boleh diubah **minimal** (tambah jenis run `diagram` dan pemuatan driver-nya).
Bagian lain mesin tidak diubah.

**Server**
- `src/lib/server/diagram/state.ts`: proyek Diagram di `projects.metadata` (kind `diagram`, tanpa tabel baru): daftar
  diagram (maks. 24, tiap diagram menyimpan 5 versi lama), rencana (maks. 12 butir), bahan (maks. 12), chat (60 pesan).
- `repository.ts`: semua tulis memakai kunci baris; tulisan AI hanya diterima bila klaim run masih sah. Simpan edit manual
  menerima draf yang belum lolos pemeriksaan (pemeriksaan tetap saat ekspor/persetujuan). Versi dibuat saat sumber
  berganti (AI ↔ manual) dan saat AI merevisi; versi bisa dipulihkan (versi sekarang ikut masuk riwayat).
- `assistant.ts` (driver `diagram`): tool `askUser`, `proposePlan` (kartu rencana), `readDiagram` (spec ringkas dari
  isi terakhir, termasuk edit manual), `writeDiagram` (satu diagram; divalidasi `buildDiagramFromSpec`, kesalahan
  dikembalikan ke AI; hasil memberi tahu bila saat dicetak dipecah), dan tool bahan Laporan (daftar/baca/lihat gambar).
  Sequence di chat dibatasi 5 peserta (K32). Satu diagram gagal dilewati, sisanya tetap dibuat; maks. ±6 per giliran.
- Rute `/api/diagram` (daftar/buat), `/api/diagram/[id]` (baca/ganti nama/hapus), `chat`, `run`, `materials`,
  `diagrams` (simpan/hapus), `restore`. Batas laju `diagram:*`.

**Tampilan** (`/uml-builder`)
- Modal "AI UML Assistant", mode Langsung/Tanya Dulu, pembaca gambar lama, dan overlay progres lama dibuang. Tombol AI
  membuka panel chat di kanan (`DiagramChatPanel`): riwayat chat, pilihan jawaban, kartu rencana dengan status per
  diagram, progres run, lampiran (kode, ZIP, DOCX/PDF, gambar, teks panjang → .txt), daftar bahan.
- Baris tab di atas kanvas: pilih/buat/ganti nama/hapus proyek, tab per diagram, riwayat versi. Jenis diagram baru dibuat
  lewat pilihan "Jenis Diagram". Diagram baru dari AI langsung dibuka; diagram yang sedang dibuka dimuat ulang bila AI
  merevisinya (kecuali ada edit manual yang belum tersimpan).
- "Simpan Proyek" diganti simpan otomatis ke server (1,5 dtk setelah edit). Diagram lama di localStorage dipindah
  sekali ke proyek "Proyek Diagram" (atau "Diagram lama dari perangkat ini" bila sudah ada proyek).
- Diagram dari Laporan (prefill) tetap tampil dan tidak disimpan otomatis; kaitan "Setujui ke Laporan" tetap ada saat
  pengguna membuka tab lain (diagram di tab itu yang dikirim).

**Berbeda dari usulan 36.2 (keputusan pelaksanaan, perlu diketahui pemilik):**
- Panel chat di kanan sebagai laci (kanvas tetap lebar), bukan kolom kiri.
- Rencana diubah lewat chat (belum ada kotak centang); "Coba lagi" diketik di chat, belum berupa tombol.
- **Belum dikerjakan:** `<<include>>`/`<<extend>>`, batas sistem (use case), dan fork/join (activity) yang dibuat AI.
  Format spec saat ini belum mendukungnya; perlu perubahan pipeline + tata letak + aturan cetak tersendiri.

**Uji:** `scripts/diagram-chat.test.ts` (6 tes: semua contoh lolos `buildDiagramFromSpec`, spec rusak ditolak dengan
daftar masalah, spec dari diagram tersimpan bisa dibangun ulang, batas rencana/versi, teks panjang). Belum dicoba di
browser (perlu login) dan belum ada panggilan AI sungguhan.
## 37. Chat: teks panjang menjadi lampiran .txt (permintaan pemilik 2026-12-04, DIKERJAKAN, branch `fix/chat-teks-panjang` DIGABUNG ke main 2026-12-04)

Masalah: chat Laporan menolak pesan panjang ("Pesan terlalu panjang", batas server 8.000 karakter); Presentasi memotong
diam-diam di 4.000; Tugas dibatasi 6.000. Pemilik meminta perilaku seperti ChatGPT/Claude: tanpa batas kirim.

Keputusan K37: teks lebih dari 4.000 karakter tidak ditolak. Saat ditempel, teks langsung menjadi lampiran
"Teks tempel n (x karakter).txt"; saat diketik lalu dikirim, isi pesan dipindah ke lampiran .txt dan pesan chat
diganti kalimat pendek yang meminta AI membaca lampiran. Lampiran dibaca AI lewat jalur bahan yang sudah ada
(`/api/context/extract` + bahan sesi, atau unggah file Tugas). Batas server tidak diubah.

Berkas: `src/lib/client/report-attachments.ts` (`LONG_TEXT_CHARS`, `textAttachment`, `splitLongMessage`),
`src/app/dashboard/page.tsx` (Laporan), `src/components/presentation/PresentationChat.tsx` (batas `maxLength`
dibuang), `src/components/tugas/AdminAssistantChat.tsx` (batas `maxLength` dibuang). Batas ukuran file lampiran
tetap berlaku. Belum diuji di browser (perlu login).

## 38. UML Builder: keluhan kerapian editor (laporan pemilik 2026-12-06, screenshot ERD/Activity/Sequence/State, DIKERJAKAN)

Pemilik melaporkan 4 screenshot dari editor UML Builder (bukan hasil AI; label/garis dipakai bersama editor dan
cetak lewat `edge-route.ts`/`scene.ts`/`render-svg.ts`):
1. ERD padat (10 diagram, banyak relasi): label relasi ("memiliki", "mengajukan", dst.) dan angka kardinalitas
   saling menimpa di beberapa titik.
2. Activity diagram: elemen terlihat terpotong di tepi kanvas saat digulir, dan satu garis balik (loop) merute ke
   luar lewat sisi kiri semua kotak.
3. Panel "Properti Elemen" (mis. memilih participant Sequence) tidak punya tombol tutup; harus Escape atau klik
   area kanvas kosong untuk kembali, tidak jelas bagi pengguna.
4. State diagram: label guard panjang ("selesaikan proyek [...]") pecah per-huruf jadi kolom sangat sempit; dan
   permintaan agar label garis tidak pakai kotak latar putih, cukup teks tebal yang jelas.

**Dikerjakan (kode, lolos tsc + lint + `uml-quality`/`uml-print`/`uml-structure`):**
- `src/lib/uml/edge-route.ts` (`layoutPlainLabel`): lebar label tidak pernah dipaksa lebih sempit dari kata
  terpanjangnya. Sebelumnya algoritma penghindar tumpang tindih (`scene.ts`) mencoba varian lebar sempit (90/120 px)
  untuk mencari posisi kosong; pada label panjang (guard state) ini memaksa kata dipotong per huruf. Sekarang lebar
  efektif = `max(lebar diminta, lebar kata terpanjang)`, jadi tetap dibungkus per kata.
- `src/components/diagram/Edge.tsx` dan `src/lib/uml/render-svg.ts` (`renderLabel`): kotak latar putih pada label
  garis dihapus; teks dirender tebal (700) dengan garis tepi putih (stroke 4px, `paint-order: stroke`) supaya tetap
  terbaca di atas garis/bentuk tanpa kotak. Berlaku di editor dan di gambar ekspor (DOCX/PNG) sekaligus.
- `src/app/uml-builder/page.tsx`: tombol tutup (ikon X) ditambahkan di header panel "Properti Elemen"
  (`setSelectedNodeId(null)`), selain Escape dan klik kanvas kosong yang sudah ada.

**Dijelaskan ke pemilik (bukan kode):** arti notasi kardinalitas ERD (0..1/1/0..*), kenapa satu edge activity
merute keluar lewat sisi kotak (menghindari menembus kotak lain antara titik asal dan tujuan, bukan bug), dan
potongan di tepi kanvas (Activity) adalah kanvas tergulir, bukan elemen di luar batas.

**Belum dikerjakan saat laporan di atas ditulis** (sekarang sudah ada rencana 2 tahap yang disetujui pemilik,
lihat sub-bagian di bawah):
- ERD padat (banyak entitas + relasi) masih bisa menghasilkan label saling menimpa.
- Notasi kardinalitas alternatif (crow's-foot) belum dibuat.

### 38.1. Tahap 1 — Notasi kardinalitas crow's-foot (DIKERJAKAN, lolos semua uji)

Pemilik setuju mengganti angka kardinalitas ("0..1", "1", "0..*") dengan simbol crow's-foot standar, dan
meminta rencana dikirim dulu sebelum eksekusi (rencana disetujui, lihat plan file sesi). Berlaku untuk ERD dan
Class diagram (field `fromCardinality`/`toCardinality` yang sama di `structure.ts`); diagram lain tidak
terpengaruh. Nilai bebas di luar 4 pola standar (`1`, `0..1`, `1..*`/`1..n`/`many`, `0..*`/`0..n`/`*`) tetap
dirender sebagai teks (jaring pengaman, bukan dipaksakan ke simbol).

**Kode yang diubah:**
- `src/lib/uml/theme.ts`: konstanta geometri simbol baru (`CARDINALITY_TICK`, `CARDINALITY_FOOT_REACH`,
  `CARDINALITY_FOOT_SPREAD`, `CARDINALITY_GAP`, `CARDINALITY_CIRCLE_R`, `CARDINALITY_SPAN`, `CARDINALITY_SPREAD`).
- `src/lib/uml/edge-route.ts`: `cardinalityKind()` (klasifikasi nilai → simbol atau `text`) dan
  `cardinalityShapes()` (geometri simbol sebagai `SvgPrimitive[]`, dipakai bersama React dan SVG string).
  `EdgeRoute.cardinalities` berubah jadi `CardinalityMark[]` (titik jangkar + arah garis, bukan posisi teks siap pakai).
- `src/lib/uml/scene.ts`: `cardBox()` dan pencarian posisi di `placeAnnotations()` bercabang menurut jenis
  (simbol: jejak tetap sepanjang garis, tidak digeser menyamping — notasi standar; teks: perilaku lama,
  `measureText`). `markerBoxes()` sekarang menyertakan id edge pemilik tiap penanda (panah/belah ketupat), supaya
  simbol kardinalitas yang sengaja menempel pada penanda MILIK EDGE YANG SAMA tidak dianggap tabrakan (hanya
  penanda milik edge lain yang dihindari) — perlu juga karena simbol harus tetap di atas garis, tidak bisa digeser
  menyamping seperti teks. Entitas tempat simbol menempel juga dikecualikan dari pemeriksaan "menimpa kotak"
  (bersentuhan dengan entitasnya sendiri memang bagian dari notasi).
- `src/components/diagram/Edge.tsx` & `src/lib/uml/render-svg.ts`: render simbol lewat `cardinalityShapes()`
  (garis pendek/lingkaran kosong/garpu tiga cabang), kind `text` tetap pakai `<text>` seperti sebelumnya.
- `scripts/uml-quality.test.ts`: test baru untuk klasifikasi nilai + ERD dua-entitas dengan keempat simbol,
  `auditDiagram` nol pelanggaran.

**Verifikasi:** `tsc --noEmit`, `eslint` (berkas di atas) bersih; suite UML penuh
(`uml-quality`, `uml-print`, `uml-structure`, `uml-u1`, `diagram-chat`) 51+8 test, semua lolos.

**Catatan debugging:** simbol "satu" (dua garis pendek) sempat bentrok dengan penanda belah ketupat
(agregasi/komposisi) pada Class diagram padat ("Sistem Pengaduan", "...Lengkap") — kedua-duanya memang
ditempatkan di ujung garis yang sama by design. Diperbaiki dengan mengecualikan penanda milik edge yang sama
dari pemeriksaan tabrakan (lihat perubahan `markerBoxes` di atas); bukan bug di Tahap 2, murni konsekuensi
notasi simbol yang baru.

### 38.2. Tahap 2 — ERD/Class padat: label tidak lagi saling menimpa (DIKERJAKAN, lolos semua uji)

Sesuai urutan di rencana: tambah dulu test tegas yang gagal (ERD 10 entitas, relasi "mengajukan"/"memiliki"/
"ditugaskan sebagai"/"mencatat" menumpuk di satu entitas pusat "pengaduan", meniru laporan pemilik), lalu
perbaiki bertahap sampai lolos, diuji ulang ke suite penuh di tiap langkah (tidak ada langkah yang diterima
kalau merusak contoh lain yang sudah lolos).

**Test baru:** `scripts/uml-print.test.ts` — "ERD padat (10 entitas, relasi menumpuk di entitas pusat) tidak
saling menimpa". Awalnya gagal dengan 16 pelanggaran (`auditDiagram` tidak kosong).

**Perbaikan bertahap:**
1. `src/lib/uml/structure.ts` (`layoutStructure`): jarak antarentitas ERD (`gap`) ditambah sesuai kepadatan
   relasi (`jumlah relasi / jumlah entitas`), bukan konstanta tetap — ERD kecil/renggang (seperti contoh
   "ERD Sistem Pengaduan") tetap memakai jarak lama, hanya ERD padat yang direnggangkan lebih jauh.
2. `src/lib/uml/scene.ts` (`placeAnnotations`, bagian label garis): ditambah kandidat jarak tegak lurus lebih
   jauh dari garis (0/18/36/60/84 px, bukan cuma dekat garis) dan dua kandidat posisi di luar ujung garis
   (sedikit melewati titik asal/tujuan) — dipakai hanya kalau kandidat dekat garis/di antara kedua ujung semua
   bentrok (skornya lebih tinggi lewat penalti jarak, jadi tetap bukan pilihan utama untuk diagram biasa).
3. Setiap langkah dijalankan ke suite UML penuh; langkah yang sempat membuat contoh ERD/Class lain gagal
   (pernah terjadi dengan kenaikan jarak yang terlalu besar) ditolak dan nilainya disesuaikan ulang sebelum lanjut.

**Akar masalah sisa (butuh langkah 2 untuk diselesaikan, bukan cukup langkah 1 saja):** satu kasus di test baru
("mengajukan" pada garis dosen→pengaduan) punya label lebih lebar dari garisnya sendiri (kata tunggal panjang,
tidak bisa dipecah per kata sejak perbaikan U3 sebelumnya) sehingga di posisi mana pun SEPANJANG garis, kotak
labelnya tetap menimpa garis lain (riser vertikal pengaduan→notifikasi) yang kebetulan lewat persis di
tengahnya. Solusinya bukan menambah jarak terus (sudah dicoba, tidak menolong — garis lain tetap lewat di
tengah berapa pun jarak diperbesar), tapi kandidat posisi "sedikit melewati ujung garis" (langkah 2 poin kedua)
yang menggeser label ke luar area yang ditimpa.

**Verifikasi akhir (kedua tahap):** `tsc --noEmit` bersih, `eslint` bersih di semua berkas yang disentuh,
suite UML penuh (`uml-quality`, `uml-print`, `uml-structure`, `uml-u1`, `diagram-chat`) — 60 test, semua lolos
termasuk test ERD padat baru. Tidak ada regresi pada 15 contoh cetak yang sudah ada sebelumnya.

**Catatan:** browser belum diuji langsung di mesin ini (DB lokal tidak jalan); hasil diverifikasi lewat test
otomatis (audit kerapian yang sama persis dipakai editor & cetak) dan pembacaan kode. Pemilik yang mengonfirmasi
tampilan akhir setelah deploy.

## 39. Verifikasi email OTP (Resend) + Login Google (permintaan pemilik 2026-12-13, SELESAI DIKERJAKAN)

Permintaan pemilik: OTP email asli (bukan placeholder) + login Google, dengan syarat akun lama cukup verifikasi
OTP ke email lama (tidak disuruh ganti email/daftar ulang). Mengerjakan Tahap 7 dan K10 (lihat bagian 3, 5).

**Keputusan pemilik 2026-12-13:**
- Email OTP dikirim lewat **Resend**.
- Google OAuth Client ID/Secret **belum dibuat** saat kode ini ditulis — pemilik perlu bikin sendiri di Google
  Cloud Console dan mengisi env `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` di server.
- Domain tetap **keluhkampus.my.id** dulu (rencana beli `keluhkampus.id` terpisah, tidak menghambat fitur ini).
- Login Google dengan email yang sama dengan akun manual lama → **ditautkan otomatis**, tanpa cabut sesi lama
  atau paksa reset sandi (K10, versi lebih sederhana dari usulan awal).
- Halaman `/privasi` dan `/ketentuan` dibuat sebagai draf (wajib ada link-nya di consent screen Google OAuth).

**Skema database** (`database-hotfix-2026-12-13-email-auth.sql`, WAJIB dijalankan bareng deploy kode ini —
tanpa kolom `email_verified_at`, register/login akan error):
- `users.password_hash` jadi nullable (akun Google-only tidak punya password).
- `users` tambah `email_verified_at` (null = belum verifikasi, termasuk semua akun lama otomatis).
- Tabel baru `auth_accounts` (tautan provider OAuth → user) dan `email_otps` (kode OTP di-hash, TTL 10 menit,
  maks. 5 percobaan salah).

**Alur:**
- Register baru: user dibuat dulu (`email_verified_at` masih null), OTP dikirim, sesi BELUM dibuat sampai OTP
  benar (`POST /api/auth/verify-otp`).
- Login lama yang `email_verified_at` masih null (akun sebelum fitur ini ada): begitu password benar, server
  otomatis kirim OTP ke email yang sama dan minta verifikasi dulu — sesuai permintaan "tinggal verifikasi OTP
  email lamanya", tanpa ganti email atau daftar ulang.
- Login Google (`/api/auth/google/start` → `/api/auth/google/callback`): server-side redirect classic OAuth2
  (bukan Google JS SDK, supaya tidak perlu ubah CSP). `id_token` diverifikasi lewat JWKS Google pakai `jose`
  (dependency yang sudah ada, tidak nambah library baru). Email dari Google yang cocok dengan akun lama →
  ditautkan otomatis dan `email_verified_at` diisi (Google sudah memverifikasi emailnya).

**Berkas baru:** `src/lib/server/email.ts`, `src/lib/server/email-otp.ts`, `src/app/api/auth/verify-otp/route.ts`,
`src/app/api/auth/resend-otp/route.ts`, `src/app/api/auth/google/start/route.ts`,
`src/app/api/auth/google/callback/route.ts`, `src/app/privasi/page.tsx`, `src/app/ketentuan/page.tsx`,
`scripts/email-otp.test.ts`. Berkas diubah: `prisma/schema.prisma`, `src/lib/server/auth.ts` (`verifyPassword`
terima hash null), `src/lib/server/analytics.ts` (`recordLogin` tambah method `"otp"`),
`src/app/api/auth/{register,login}/route.ts`, `src/components/AuthProvider.tsx`, `src/app/login/page.tsx`
(tambah mode OTP + tombol "Masuk dengan Google"), `DEPLOYMENT.md` (env var baru).

**Verifikasi:** `npx prisma validate`/`generate` lolos, `scripts/email-otp.test.ts` (5 test baru: kode ter-hash,
rate limit kirim ulang, kode salah/expired/habis percobaan, kode benar sekali pakai) + seluruh suite
`scripts/security-auth.test.ts` tetap lolos, `tsc --noEmit` bersih, `eslint` bersih di semua berkas yang
disentuh. Login Google tidak bisa diuji otomatis end-to-end (butuh akun Google asli) — diverifikasi manual oleh
pemilik setelah `GOOGLE_CLIENT_ID`/`SECRET` diisi di server.

**Yang masih perlu pemilik lakukan (bukan bagian kode):**
1. Daftar Resend, verifikasi domain `keluhkampus.my.id` (3 DNS record di cPanel Zone Editor), ambil API key.
2. Buat project Google Cloud Console → OAuth consent screen (isi link `/privasi` dan `/ketentuan`) → Credentials
   → OAuth Client ID (Web) → redirect URI `https://keluhkampus.my.id/api/auth/google/callback`.
3. Isi env server: `RESEND_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (lihat `DEPLOYMENT.md`).
4. Jalankan `database-hotfix-2026-12-13-email-auth.sql` di phpPgAdmin **bareng** deploy kode ini, bukan belakangan.

**Perubahan 2026-12-13 (sore, permintaan pemilik "login google dan otp di cPanel"):** pengiriman email diganti dari
Resend ke **SMTP akun email cPanel** (`noreply@keluhkampus.id`, paket `nodemailer`), mengikuti pola webtokoku yang
sudah terbukti masuk inbox Gmail dari hosting yang sama (mencoba IP domain lalu 127.0.0.1 port 465/587/25). Env
baru: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM` (opsional); `RESEND_API_KEY` tidak
dipakai lagi. Di production tanpa SMTP, pengiriman OTP gagal dengan error (tidak lagi diam-diam dicetak ke log).
Domain bawaan redirect Google diganti ke `https://keluhkampus.id`. Hotfix SQL menandai akun `ADMIN` sebagai sudah
terverifikasi agar pemilik tidak terkunci bila SMTP bermasalah; akun USER lama tetap diminta OTP. Langkah pemilik
di atas (Resend, `keluhkampus.my.id`) diganti dengan: buat akun email noreply di cPanel, isi env SMTP + Google,
redirect URI `https://keluhkampus.id/api/auth/google/callback`, jalankan hotfix SQL, lalu deploy. Masih belum
di-commit sampai pemilik meminta.

**Deploy (2026-12-13 malam):** pemilik membuat `noreply@keluhkampus.id` (Email Deliverability Valid), Google Client
"KeluhKampus Web" (project `keluhkampus`), mengisi env SMTP + Google di Setup Node.js App, dan menjalankan hotfix
SQL. Commit `a0ebcd0` gagal di CI karena `npm audit` (nodemailer 6 punya celah level tinggi); dinaikkan ke
nodemailer 10 di `91cefc6`, deploy sukses. Cek langsung: `/login`, `/privasi`, `/ketentuan` 200;
`/api/auth/google/start` mengalihkan ke Google dengan client ID dan redirect URI `keluhkampus.id` yang benar;
`/api/auth/verify-otp` menjawab normal. Berkas P5 tidak ikut. Sisa: Branding + Publish app di Google, uji login
Google dan kirim OTP oleh pemilik, lalu rotasi kunci yang sempat terlihat di screenshot (password noreply, Google
Client Secret, `AI_API_KEY`, `AUTH_JWT_SECRET`, password database).

**Tambahan 2026-12-13 malam:**
- Jendela Masuk di navbar (`AuthMenu.tsx`) sebelumnya tidak punya tombol Google dan menutup diri setelah daftar
  tanpa sesi (mengabaikan `needsVerification`). Diperbaiki di `654e0d4`: tombol Google + langkah kode OTP.
- **Lupa password mandiri (permintaan pemilik "atur juga fitur lupa password"):** `POST /api/auth/forgot-password`
  (kirim kode ke email; respons sama walau email tidak terdaftar) dan `POST /api/auth/reset-password`
  ({email, code, password} → simpan password baru, tandai email terverifikasi, hapus semua sesi lama, langsung
  masuk). Memakai tabel `email_otps` yang sama (kode membuktikan pemilik email; tanpa perubahan skema/SQL). Email
  kode reset punya subjek dan teks sendiri. Link "Lupa password?" ada di jendela Masuk dan halaman `/login`. Akun
  Google-only bisa memakai alur ini untuk mengatur password pertama kali.

## 40. Log progres 2026-12-13 (tambahan untuk bagian 7)

### 2026-12-13
- Verifikasi email OTP asli (Resend) + login Google selesai dikerjakan, lihat bagian 39 untuk detail lengkap.
  Belum di-commit/push — menunggu pemilik minta.
- **Status ditahan (keputusan pemilik 2026-12-13):** kode OTP + Google login **jangan di-commit dulu**. Pemilik
  belum siap mengisi data/env (akun Resend, Google OAuth Client ID/Secret, env server, hotfix SQL). Perubahan
  tetap tinggal sebagai berkas belum di-commit di working tree `main` — hati-hati saat commit pekerjaan lain:
  jangan ikut menyertakan berkas fitur ini (lihat daftar berkas di bagian 39).
- **Domain `keluhkampus.id` sudah dibeli pemilik**, tinggal disambungkan. Saat fitur ini diaktifkan, pakai domain
  final yang dipakai saat itu: verifikasi domain itu di Resend, isi `EMAIL_FROM` dengan alamat di domain itu,
  `AUTH_ORIGIN`/`NEXT_PUBLIC_SITE_URL` ke domain itu, dan redirect URI Google ke
  `https://<domain>/api/auth/google/callback`. Kode tidak perlu diubah (cadangan bawaan di kode masih
  `keluhkampus.my.id`, hanya dipakai kalau env kosong).
- Cek status proyek: `npm test` penuh sempat gagal 1 tes (`security-request.test.ts`, daftar dependensi route
  login/register belum memuat `@/lib/server/email-otp`). Daftar diperbarui (ikut berkas fitur OTP, belum di-commit);
  sekarang 444/444 lulus.
- Cek ulang status Presentasi (pemilik merasa P4–P6 dan Fase 3 sudah dikerjakan; dicek di kode, tidak diubah):
  - P4: **akar masalah gagal sudah diperbaiki di bagian 34** (bug Zod `deckAuditRound`, bukan gangguan provider).
    Kandidat hemat yang belum: `COMMIT_TOOL` masih dikirim di setiap langkah chat (`assistant.ts:54`) walau ditolak.
  - P5: **belum**. Banner error masih tombol "Muat ulang hasil" (`PresentationWorkspace.tsx:368`), status antre masih
    "Antre, melanjutkan…" (`agent-run.ts:176`), belum ada tombol "Coba lagi" yang melanjutkan run.
  - P6: tes XML animasi ada (`presentation-motion.test.ts`), uji di PowerPoint asli belum tercatat.
  - Fase 3: **sebagian besar sudah ada**. AI mengusulkan 2–5 gambar per deck (`setPlan.images`, maks. 8, peran
    hero/background/cutout), sampul + 2 usulan pertama dibuat otomatis, sisanya dari panel Rencana. Yang belum dari
    rancangan 24: pertanyaan khusus gaya gambar (foto/datar/cat air/3D), 2 latar tetap untuk seluruh deck, elemen
    berlatar transparan.
- **Catatan pemilik 2026-12-13:** perhitungan biaya AI (rupiah di panel, `ai-cost.ts`, harga per model) perlu
  dievaluasi ulang karena memakai MindAku. Dikerjakan nanti, menunggu pemilik.
- **Pindah domain ke `keluhkampus.id` (2026-12-13):** hosting JKC menyambungkan domain baru dan memasang 301
  `keluhkampus.my.id` → `keluhkampus.id`. Saat dicek, `keluhkampus.id` membalas **500** (halaman error server, bukan
  dari aplikasi). Atas permintaan pemilik (hosting minta push satu perubahan agar build ulang), commit `2e2aa30`
  di-push ke `main`, isinya hanya urusan domain: `deploy.yml` (build `NEXT_PUBLIC_SITE_URL` dan cek rilis ke
  `keluhkampus.id`; cek rilis menolak redirect sehingga tanpa ini deploy pasti merah), cadangan domain di
  `next.config.ts`, `seo/site.ts`, `csrf-origin.ts`, dan `server.js` membuang prefix `/keluhkampus.my.id` maupun
  `/keluhkampus.id`. Fitur OTP dan P5 tidak ikut.
  - Wajib dicek pemilik di cPanel → Setup Node.js App → env: bila ada `AUTH_ORIGIN` atau `NEXT_PUBLIC_SITE_URL`
    berisi `keluhkampus.my.id`, ganti ke `https://keluhkampus.id`. Kalau tidak, semua login/simpan ditolak
    "Permintaan lintas situs ditolak".
  - Subdomain `admin.keluhkampus.id` belum ada DNS-nya (belum bisa dibuka).
  - Hasil deploy `2e2aa30` (run GitHub 49060918217): build, tes, kirim bundle, ekstrak, restart **berhasil**; hanya
    langkah "Verify Active Production Release" gagal karena situs tetap 500. Aplikasi baru **sudah jalan** (permintaan
    ke `https://keluhkampus.id/keluhkampus.my.id/...` dijawab Next.js build baru, CSP sudah `keluhkampus.id`), tetapi
    semua jalur biasa (`/`, `/login`, `/robots.txt`, `/favicon.ico`) dijawab 500 oleh LiteSpeed sebelum sampai ke
    aplikasi. 500 ini sudah ada sebelum push. Penyebab ada di pengaturan server domain baru (.htaccess atau Node.js
    App untuk `keluhkampus.id`), perlu dicek hosting lewat error log. Tanpa itu, login dan cek pemakaian di web
    belum bisa dilakukan.
- **P5 Presentasi (2026-12-13, DIKERJAKAN, belum di-commit):** status antar-segmen "Antre, melanjutkan…" diganti
  "Menyiapkan langkah berikutnya…" (`agent-run.ts`, berlaku juga di Laporan). Banner error Presentasi: bila run AI
  gagal, tombolnya "Coba lagi" (mengirim giliran chat baru "Coba lagi permintaan terakhir saya…", riwayat chat tetap
  dibaca AI); error lain tetap "Muat ulang". Melanjutkan run yang gagal di tempat tidak dikerjakan karena perlu
  mengubah `engine.ts` (perlu izin pemilik). `tsc` dan eslint bersih; belum dicoba di browser.
- **Situs `keluhkampus.id` hidup (2026-12-13):** atas instruksi hosting, `public/.htaccess` diubah agar rewrite ke
  folder `/keluhkampus.id/` (commit `4c6931f`, deploy run 49069279876 hijau). `/` dan `/login` 200, `/api/release`
  = `4c6931f`, `keluhkampus.my.id` 301 ke `.id`.
- **Pemeriksaan pemakaian akun pemilik di situs produksi (2026-12-13, hanya baca, tidak ada yang diubah):**
  temuan dan akar masalah (BELUM diperbaiki, menunggu pilihan pemilik):
  - A. Chat Laporan "Data yang dikirim terlalu besar" (4 kali, sesi Smart Radar): `extractMaterialImages` dan
    `viewMaterialPages` (`material-tools.ts`, `VIEW_MAX = 6`, tiap gambar s.d. 4 MB) mengirim gambar mentah ke model;
    gambar menumpuk di pesan run sampai provider menolak (413). Usulan: perkecil ke ±1024 px JPEG dan batasi total
    byte per panggilan.
  - B. Tulis ulang tak sengaja: chip "Tulis ulang semua" (`dashboard/page.tsx:934`) berwarna utama, tanpa konfirmasi,
    di sebelah "Kirim file DOCX". Satu klik menjalankan job penuh (±587 rb token) dan menimpa revisi serta data
    pengguna (placeholder `[ISI DATA]` kembali). Usulan: dialog konfirmasi + chip biasa.
  - C. Bug `reviseSection` (`assistant.ts:647` dan `:853`): bagian berakhir di heading level apa pun, jadi revisi bab
    H2 hanya mengganti judul dan pengantar sehingga subbab lama tertinggal (dobel 4.x dan 27.x). `index: idx` memakai
    urutan semua heading sebagai nomor bab sehingga muncul "27.1", "40.1". Ekspor DOCX tetap benar (dicek di Word),
    tetapi AI sempat salah menjelaskan ke pengguna. Usulan: akhir bagian = heading berikut dengan level ≤ level
    sendiri; nomor bab = urutan di antara H2.
  - D. Pemeriksa sitasi salah tandai (`generate-report.ts:1323`): nama penulis berakhiran " -" menghasilkan nama
    belakang "-"; daftar penulis "A, B, C, dan D (2026)" hanya menangkap penulis terakhir. Usulan: buang tanda baca di
    akhir nama, pakai penulis pertama, arahkan penulis AI ke APA 7 "et al." untuk 3+ penulis.
  - E. Sistemik Laporan: hampir semua job selesai "dengan catatan audit"; tabel hasil uji berisi `[ISI DATA ...]`
    karena data uji tidak ditanyakan di awal; sitasi hantu ikut dari bahan pengguna; permintaan "laporan sederhana"
    tetap berjalan mode lengkap 3 putaran audit (290–620 rb token); ±39 foto dokumentasi tidak dipasang oleh job penuh.
  - F. Biaya: konfigurasi `/api/admin/ai-cost` masih harga sonnet $2/$10, gambar $0,05, batas mati; belanja bulan ini
    Rp55.510 (akun pemilik Rp49.882, 730 panggilan). Tidak cocok dengan tarif MindAku. Masuk evaluasi biaya yang
    ditunda pemilik.
  - G. Presentasi: banyak proyek kosong "Presentasi baru"; pengguna berkali-kali tertahan "terima atau buang hasil
    dulu" dan mengira gambar hilang karena usulan belum diterima; minta lebih dari 20 slide tetapi batas skema 20
    (`presentation/model.ts:129`) tanpa penjelasan dari AI; pertanyaan berulang (topik, animasi); bingkai lingkaran
    sampul tampil kotak; satu run gagal "Layanan AI belum dapat menyelesaikan permintaan" (10 Nov, sebelum bagian 34).
  - Diagram (proyek BuildControl, 10 diagram): berjalan normal, tidak ada keluhan.
- **Perbaikan temuan A–D + unggah file besar (2026-12-13, DIKERJAKAN, belum di-commit), lihat bagian 41.**

## 41. Unggah file bahan hingga 100 MB dan perbaikan temuan A–D (permintaan pemilik 2026-12-13, DIKERJAKAN)

Permintaan pemilik: "mulai perbaiki", dan pengguna harus bisa mengirim file 50–100 MB seperti ChatGPT; sistem yang
memecah sendiri, tidak semuanya ditumpuk di database, tanpa mengurangi kemampuan atau kenyamanan pengguna.

**Keputusan desain**
- Unggahan berpotongan: browser memecah file menjadi potongan 6 MB (`UPLOAD_CHUNK_BYTES`), jauh di bawah batas body
  LiteSpeed (±10–12 MB), lalu server menyambungnya di disk dan mencatat satu baris `file_uploads`. Batas bahan
  100 MB untuk semua pengguna (`MAX_MATERIAL_FILE_BYTES`), gambar 15 MB (diperkecil di server sebelum dibaca AI).
- File utuh hanya di disk (`UPLOAD_DIR`). Database menyimpan metadata file dan ringkasan teks bahan (dibatasi seperti
  sebelumnya); AI membuka isi lengkap lewat tool bahan saat perlu.
- Potongan gagal dikirim ulang otomatis (maks. 4 kali, jeda bertambah); balasan yang hilang ditangani dengan offset
  (server memberi tahu posisi yang benar). Unggahan yang ditinggal dihapus otomatis setelah 6 jam; maksimal 12
  unggahan belum selesai per pengguna.
- Berlaku di chat Laporan, Presentasi, dan Diagram. Laporan menampilkan progres "Mengunggah … 45%" lalu "Membaca isi…".
  Studio dan Tugas tidak diubah.

**Berkas**
- Baru: `src/lib/storage/chunked-upload.ts`, `src/app/api/files/chunked/route.ts` (mulai),
  `src/app/api/files/chunked/[uploadId]/route.ts` (PUT potongan, POST satukan, DELETE batal),
  `src/lib/client/chunked-upload.ts`, `scripts/chunked-upload.test.ts`.
- `/api/context/extract` menerima JSON `{ fileId }` (file hasil unggahan berpotongan); jalur multipart lama tetap.
  Batas laju naik dari 8 menjadi 24 per 10 menit (10 lampiran sekaligus dulu kena batas).
- `upload.ts`: `saveUploadFromFile` (hash per aliran, file dipindah tanpa dimuat ke memori). `csrf-origin.ts`:
  `assertSameOriginRequest` untuk body biner.
- Dokumen besar: `bounded-archive.ts` tidak lagi menghitung folder media DOCX/PPTX/XLSX ke batas 24 MB isi dokumen;
  `extractDocx` mengganti gambar dengan file kosong sebelum membaca teks; pengambilan gambar memakai jatah totalnya
  sendiri (bukan 24 MB). Ini akar masalah "gambarnya ga masuk semua" di Presentasi dan foto dokumentasi yang hilang
  di Laporan: DOCX penuh foto berhenti dibaca di 24 MB.

**Temuan A–D (bagian 40)**
- A. `material-tools.ts`: gambar ke AI diperkecil ke JPEG sisi 1280 px (`toVisionImage`), total ±2,5 MB per
  panggilan, sisanya lewat `showFrom`. `engine.ts` (perubahan kecil, atas permintaan "mulai perbaiki"): hanya 2 pesan
  gambar hasil tool terakhir yang tetap dikirim; gambar lama diganti keterangan. Gambar lampiran pengguna tidak
  disentuh. Ini juga mencegah row run di database membengkak oleh base64.
- B. Chip "Tulis ulang semua" tidak lagi berwarna utama dan meminta konfirmasi dengan penjelasan bahwa revisi dan
  data akan diganti.
- C. `reviseSection`: bab (##) diganti beserta subbabnya, subbab (###) ditulis sebagai bagian bab dengan nomor bab
  induk, nomor bab = urutan di antara heading ##, judul persis didahulukan. Bab di atas 14.000 karakter diminta
  direvisi per subbab agar isi tidak hilang. Deskripsi tool menjelaskan bahwa penomoran DOCX sudah otomatis.
- D. Pemeriksa sitasi: tanda baca di ujung nama penulis dibuang, daftar penulis naratif memakai penulis pertama,
  cadangan cocok ke penulis mana pun bila tahun sama. Penulis AI diarahkan memakai "et al." untuk 3+ penulis.

**Verifikasi**: `tsc` bersih, `npm test` 449/449 lulus (tes baru: unggahan berpotongan, DOCX 40 MB penuh foto,
batas revisi bab, sitasi). Dicoba di browser lokal: DOCX 40 MB terunggah dalam 7 potongan dengan progres, teksnya
terbaca, bahan tersimpan dengan `fileId`, folder sementara bersih; konfirmasi "Tulis ulang semua" muncul dan
membatalkan bila ditolak. Database lokal diberi hotfix email-auth (bagian 39) agar bisa login; produksi tidak disentuh.
Belum diuji di hosting asli (batas body/timeout LiteSpeed untuk potongan 6 MB).

**Belum dikerjakan**: E (mode laporan sederhana, pertanyaan data uji di awal) dan G Presentasi (penjelasan batas 20
slide, alur "terima/buang"); menunggu pilihan pemilik.

**Deploy (2026-12-13)**: commit `24d01b4` (hanya berkas bagian ini; OTP dan P5 tidak ikut) di-push ke `main`, deploy
run 49074611950 hijau, `/api/release` = `24d01b4`. `/`, `/login` 200; `/api/files/chunked` aktif (meminta login).
Unggahan file besar di hosting asli belum dicoba dengan akun sungguhan.

**Uji langsung di keluhkampus.id (2026-12-13, akun pemilik, data uji sudah dihapus)**
- Berhasil di hosting asli: DOCX 35 MB (6 potongan, 21 detik) dan DOCX 87 MB berisi 10 foto (15 potongan,
  45 detik), tiap potongan 6 MB lolos LiteSpeed (200), teks terbaca, bahan tersimpan dengan `fileId`. Bahan yang
  sama juga bisa dipasang ke proyek Diagram dan Presentasi.
- AI Laporan melihat 4 foto (35 MB) sekaligus dan menyebut isi tiap foto dengan benar.
- Revisi bab "Hasil Observasi" beserta subbabnya: tidak ada subbab dobel, bab lain tidak berubah.
- Pemeriksa sitasi (dijalankan lokal pada 19 draf asli akun pemilik, hanya baca): tanda "tidak cocok" turun dari
  218 (versi sebelum `24d01b4`) menjadi 15; sisanya kebanyakan nama dan tahun yang sama (perlu 2026a/2026b) atau
  memang tidak ada di daftar sumber.
- Ditemukan dan diperbaiki (commit lanjutan setelah `24d01b4`, atas permintaan pemilik "commit, deploy, tes ulang"):
  1. AI membuka 10 foto → gagal lagi "Data yang dikirim terlalu besar". Akar: gerbang anggaran AI
     (`ai-budget.ts`) menolak permintaan berisi lebih dari 8 gambar, sedangkan engine menyimpan 2 pesan × 6 gambar.
     Perbaikan: `limitRequestImages` di `engine.ts` memangkas gambar hasil tool dari yang paling lama sampai total
     gambar (termasuk lampiran pengguna) ≤ `MAX_AI_REQUEST_IMAGES` (8, satu sumber di `ai-budget.ts`).
  2. Foto ke-10 dari DOCX 87 MB tidak terambil: jatah gambar Laporan 80 MB → sekarang mengikuti batas bahan 100 MB.
  3. Revisi subbab 2.1 tertulis "3.1": judul dokumen "# ..." ikut dihitung sebagai bab. `chapterSections` di
     `assistant.ts` hanya menghitung heading bab (## bila ada).
  4. Presentasi tidak menemukan satu pun foto di DOCX: foto di atas 4 MB dibuang (`material-images.ts`) dan jatah
     total 40 MB. Sekarang foto s.d. 15 MB diperkecil ke sisi 2048 px JPEG lalu disimpan; jatah total 100 MB.
     Ini juga akar keluhan "gambarnya tidak masuk semua" di Presentasi (foto kamera biasanya 4–10 MB).
  5. Setelah pengguna sempat menulis "cukup jawab", permintaan "buatkan rencana laporan ... BAB I, BAB II" tetap
     dikerjakan sebagai jawaban satu bagian. `report-intent.ts`: permintaan menyusun laporan atau daftar beberapa bab
     mengembalikan mode laporan.
  6. "Tidak perlu sumber jurnal" tetap ditolak saat eksekusi ("Belum ada sumber terverifikasi"). Sekarang frasa
     tanpa sumber/jurnal/referensi mematikan sitasi dan daftar pustaka.
- Verifikasi lokal: `tsc` bersih, `npm test` 454/454 lulus (tes baru untuk tiap perbaikan di atas).
- Catatan lain (belum diubah): draf pendek tidak membuat subbab 1.1/1.2 dan 3.1 walau diminta; panjang ±900 kata
  dari target 600. File uji (35 MB dan 87 MB) tetap ada di folder unggahan akun pemilik karena belum ada fitur hapus
  file; bisa dihapus lewat cPanel bila perlu.

**Deploy dan uji ulang (2026-12-13, permintaan pemilik "commit, deploy, tes ulang")**
- Commit `55e18fd` (perbaikan 1–6 di atas), deploy hijau. Uji ulang memunculkan dua masalah lanjutan yang
  langsung diperbaiki dan di-deploy:
  - `1c97fd4`, `35fa6dc`: 10 foto tidak lagi error, tetapi AI hanya menyebut 8 dari 10, lalu berputar mengambil
    ulang (22 langkah) karena foto dicicil per kelompok dan kelompok lama terhapus. Ditambahkan label tepat sebelum
    tiap gambar, pesan gambar lama dibuang utuh (tidak dipotong sebagian), dan filter path
    `nama.docx::word/media/x.png` yang disalin AI kini menemukan gambarnya (sebelumnya 0 gambar).
  - `51fd9f5`: lebih dari 4 foto dikirim sebagai **lembar kontak** 2×2 bernomor (`contactSheet` di
    `image-convert.ts`, maks 16 foto per panggilan = 4 gambar ke AI, tetap di bawah batas 8). Urutan gambar DOCX
    kini mengikuti dokumen (`docxMediaOrder`), bukan nama file media: sebelumnya "gambar 1" berisi foto ke-9.
    Presentasi ikut memakai urutan dokumen.
- Hasil uji ulang di situs (`51fd9f5`):
  - DOCX 87 MB terunggah ulang (15 potongan, semua 200; dedup sehingga tidak menambah file). Satu percobaan
    unggah dari skrip uji berhenti di tengah tanpa pesan (skrip tidak mengulang potongan seperti browser);
    sisa unggahan itu terhapus otomatis setelah 6 jam.
  - AI Laporan menyebut 10 dari 10 foto dengan benar dalam 2 langkah (8 detik).
  - "Tidak perlu sumber jurnal": rencana langsung dieksekusi tanpa minta sumber; draf 3 bab selesai (85 detik).
  - Revisi subbab "Fasilitas Penunjang" tanpa menyebut nomor: tetap "2.2", bab lain tidak berubah.
  - Presentasi: 10 dari 10 foto DOCX terambil (sebelumnya 0), disimpan sebagai JPEG 2048×1536 ±0,7 MB.
  - Saat aplikasi dimulai ulang setelah deploy, `/api/release` sempat 500 sekitar 20–30 detik, lalu normal.
- Verifikasi lokal: `tsc` bersih, `npm test` 455/455. Data uji di situs (sesi laporan, presentasi, diagram)
  dihapus, akun logout. OTP dan P5 tetap belum di-commit.
- Masih terbuka: draf pendek tidak membuat subbab 1.1/1.2/3.1 yang diminta dan menambah subbab sendiri
  (2.3 Sintesis Hasil); E dan G dari bagian 40.

**Subbab yang diminta pada laporan pendek (2026-12-13, permintaan pemilik "ya, perbaiki")**
- Akar: bab pendek ditulis dalam satu langkah, dan daftar subbab rencana hanya dikirim ke penulis AI bila bab
  dipecah per bagian (bab panjang). Untuk laporan dengan target kata, aturan penulisan malah berbunyi "gunakan
  subheading hanya bila membantu", sehingga AI menghapus 1.1/1.2/3.1 dan menambah 2.3 sendiri. Target kata pengguna
  juga kalah oleh perkiraan halaman rencana (600 kata menjadi ±900).
- Perbaikan `generate-report.ts` (`generateChapter`): bila rencana punya subbab, AI wajib menulis persis subbab itu
  berurutan dengan heading `### N.k Judul`, tanpa menambah atau menghilangkan; daftar subbab ikut di payload
  (`bagianIni.subBab`). Bila pengguna memberi target kata, tiap bab memakai bagian dari target itu, bukan targetPages.
- `assistant.ts`: prompt perencana meminta subsections diisi persis sesuai subbab yang disebut pengguna, termasuk
  laporan pendek; nomor di depan judul subbab ("1.1 Latar Belakang") dibuang saat disimpan karena nomor dibuat sistem.
- Verifikasi: `tsc` bersih, `npm test` 456/456 (tes baru di `report-material-fix.test.ts`).
- Deploy `9ef7148` (hijau). Uji di situs: laporan "sekitar 600 kata" dengan BAB I (1.1, 1.2), BAB II (2.1, 2.2),
  BAB III (3.1) menghasilkan heading persis sesuai permintaan tanpa subbab tambahan, 543 kata, selesai 69 detik;
  rencana menyimpan subbab tanpa nomor. Sesi uji dihapus, akun logout.


## 42. Template email OTP, profil pengguna, dan katalog logo kampus (permintaan pemilik 2026-12-13, DIKERJAKAN)

**Permintaan:** email OTP yang lebih rapi; halaman profil (nama, kampus, prodi, dll.) supaya AI tidak bertanya
ulang dan sampul terisi otomatis; database logo kampus sekitar 30 kampus, wajib Universitas Muhammadiyah Palembang.

**Keputusan**
- Template email OTP: HTML berbasis tabel dengan logo, kartu kode, catatan keamanan (`email-templates.ts`),
  sudah di-deploy `420415e`.
- Logo kampus disimpan sebagai **file statis** `public/kampus/<slug>.png` (512×512, latar transparan, palet PNG,
  total ±1,8 MB) dengan katalog `src/lib/campus/catalog.ts`, bukan baris DB: data sama untuk semua pengguna.
  Profil hanya menyimpan `slug`.
- Isi katalog 31 kampus: UM Palembang (pertama), Unsri, Polsri, lalu 28 kampus nasional (UI, UGM, ITB, IPB, ITS,
  Unair, Undip, Unpad, UB, UNS, UMS, UMM, UMY, Uhamka, UMJ, UII, UIN Jakarta, Telkom, Binus, UNY, UPI, UNJ, UM,
  Unej, Unhas, USU, Unand, Unila). Sumber: Wikimedia Commons/Wikipedia; UM Palembang dari situs resminya.
  UII/UMS/UMM dipotong ke bagian lambang. UIN Raden Fatah, Bina Darma, dan PGRI Palembang **dilewati** karena
  tidak ada di Commons dan situs resminya menolak akses otomatis; penggunanya bisa unggah logo sendiri.
- Logo adalah merek milik kampus masing-masing; dipakai hanya pada dokumen pengguna dari kampus itu.
- Tabel baru `user_profiles` (1:1 `users`) lewat `database-hotfix-2026-12-14-user-profile.sql`; **pemilik
  menjalankannya di phpPgAdmin sebelum deploy**. Kalau tabel belum ada, fitur AI tetap jalan (profil dianggap
  kosong), hanya halaman Profil yang gagal memuat/menyimpan.
- Profil dipakai di asisten Laporan (prompt + isi brief yang kosong) dan Presentasi (prompt + logo sampul bila
  bahan tidak punya logo). Asisten Tugas **tidak** diberi profil karena dipakai pengelola mata kuliah (dosen),
  bukan mahasiswa.
- Paket Pro belum dikerjakan; profil menjadi tempat batasan per paket nanti (keputusan terpisah).

**Pekerjaan**
- `UserProfile` di `prisma/schema.prisma`; `src/lib/server/profile.ts` (validasi zod, simpan, blok prompt
  "PROFIL PENGGUNA" dengan aturan jangan bertanya ulang, `applyProfileDefaults` yang tidak menimpa isian sesi,
  logo untuk DOCX/presentasi); `GET/PUT /api/profile` (login, CSRF, rate limit, batas 8 KB); halaman `/profil`
  (pilih kampus dengan pencarian dan logo, atau kampus lain + unggah logo); link "Profil" di menu akun;
  `/profil` dan `/api/profile` dilindungi di `src/proxy.ts`.
- Sampul DOCX: `[Logo kampus]` diganti gambar logo profil (tinggi ±4 cm) bila ada.
- Tes baru `scripts/user-profile.test.ts` (katalog dan file logo, validasi, isi brief, blok prompt, logo di DOCX);
  tiruan modul profil ditambahkan di `report-figures.test.ts` dan `report-citations.test.ts`.
- Verifikasi lokal: `tsc` bersih, `npm test` 461/461, `security:check` lolos, `npm audit --omit=dev
  --audit-level=high` lolos. Cek visual `/profil` belum bisa di lokal (database lokal mati), dilakukan di situs
  setelah deploy.
- 2026-12-15: pemilik menjalankan SQL hotfix di `keluhkam_kamp` (SQL executed). Commit `1a9615c` (tanpa berkas
  P5), deploy hijau, `/api/release` menunjukkan `1a9615c`.
- Uji situs tanpa login: logo `/kampus/*.png` 200 image/png, `/profil` mengarah ke `/login?redirect=%2Fprofil`,
  GET/PUT `/api/profile` tanpa sesi 401, beranda 200.
- Belum: uji dengan akun (isi profil UM Palembang, laporan pendek tanpa ditanya nama/NIM/kampus, logo di DOCX dan
  sampul presentasi). Password akun pemilik dari chat lama tidak dipakai lagi; uji ini dilakukan pemilik.

**Audit langsung di situs (2026-12-15, permintaan pemilik "audit langsung ke webnya, tes semua")**
- Login akun pemilik lewat API (cookie di luar repo, dihapus setelah uji). Profil awal kosong.
- Profil: slug palsu, kolom asing (`role`), semester 40, logo bukan milik akun semuanya ditolak 400; Origin asing
  403; simpan valid 200; `/profil` 200 saat login.
- Laporan: permintaan "laporan praktikum ... sekitar 400 kata, 3 bab, tanpa sumber jurnal" tanpa menyebut
  identitas. AI langsung menyusun rencana sampul berisi nama, NIM, UM Palembang, fakultas, prodi, dan dosen dari
  profil, tanpa bertanya. Draf selesai (audit AI per bab dilewati karena pemeriksaan otomatis bersih, sesuai desain).
- **Temuan 1 (bug lama, diperbaiki):** ekspor DOCX laporan utuh dengan target kata ("sekitar 400 kata") keluar
  **tanpa sampul, tanpa logo, dan tanpa penomoran BAB**, karena `export-docx.ts` menganggap `intent.explicit.scope`
  (yang juga diset oleh target kata) sebagai ekspor sebagian. Kini ekspor sebagian hanya untuk mode non-laporan
  atau bagian tertentu yang diminta (`requestedSections`). Penulisan tetap memperlakukan target kata sebagai
  laporan pendek. Tes baru di `report-figures.test.ts`.
- Presentasi dari laporan (lewat `/chat` seperti UI): 5 slide, sampul berisi nama, NIM, prodi, dosen; AI mengisi
  `design.institution` = UM Palembang; `design.logo` = salinan logo UM Palembang milik pengguna (hash sama).
  Catatan: `/generate` adalah jalur lama tanpa akses laporan tertaut (UI memakai `/chat`), bukan bug.
- **Temuan 2 (bug lama, diperbaiki):** logo tidak masuk PPTX karena hanya kit `korporat` dan `seminar` yang
  menggambar `design.logo`. Enam kit lain (denim, kliping, vintage, penelitian, geometris, cat air) kini
  menampilkan logo di sampul dan penutup: tengah atas untuk tata letak tengah, pojok kartu untuk vintage, pojok
  kertas berseberangan dengan kupu-kupu untuk kliping, ujung garis atas sebelum kapsul institusi untuk penelitian.
  Dicek visual lewat render sampul/penutup ke PNG; tes baru di `presentation-kits.test.ts`.
- Verifikasi lokal: `tsc` bersih, `npm test` 463/463.
- Deploy `63194af` hijau. Uji ulang di situs dengan sesi yang sama: DOCX kini bersampul (logo UM Palembang
  512×512, nama, NIM, dosen, prodi, fakultas, kampus, tahun) dan bab terpisah per section; PPTX memuat logo di
  slide sampul dan penutup.
- Pembersihan: sesi laporan dan presentasi uji dihapus, profil akun pemilik dikosongkan lagi (kondisi awal),
  logout, folder uji lokal (cookie dan file login) dihapus. File hasil ekspor DOCX/PPTX dan salinan logo di
  penyimpanan akun tidak punya endpoint hapus, jadi masih ada sebagai file tak terpakai.
- Catatan kecil: judul sampul DOCX memakai judul sesi bila ada (`state.title || brief.title`). Sesi dari UI dibuat
  tanpa judul sehingga sampul memakai judul laporan; hanya sesi yang diganti namanya oleh pengguna (seperti sesi
  uji "UJI PROFIL - hapus") yang sampulnya memakai nama sesi. Belum diubah.

## 43. Semua fitur AI gagal setelah model diganti ke GPT (laporan pemilik 2026-12-20, DIPERBAIKI)

- Gejala: Claude Sonnet di MindAku sedang error. Pemilik mengganti `AI_MODEL` dan `AI_MODEL_REVIEW` ke model GPT
  (Astra 6.3), tetapi semua fitur AI (Laporan, Presentasi, Studio, Tugas) tetap membalas "Layanan AI belum dapat
  menyelesaikan permintaan".
- Penyebab: `pickModel` di `src/lib/ai/client.ts` diam-diam memetakan nama `gpt-5*`/`gpt-6*` ke bawaan
  `claude-sonnet-5` (pengaman lama dari pengukuran 2026-10-08, saat gpt-5/6 0 token dalam 60 dtk). Akibatnya
  pilihan model di env tidak pernah dipakai dan semua panggilan tetap ke Claude yang error.
- Perbaikan: nama model dari env selalu dipakai; model gpt-5/6 hanya diberi peringatan sekali di log server.
  Tes `security-ai.test.ts` disesuaikan. Verifikasi lokal: `tsc` bersih, `npm test` 463/463.
- Keputusan pemilik: model diatur lewat env cPanel. Pantau kecepatan model GPT lewat `/api/admin/ai-check`.

## 44. Perbaikan bug keluhkampus.id, Fase 0 dan Fase 1 (brief pemilik 2026-12-31, FASE 1 DIKERJAKAN dan sudah di produksi, commit `d7c028c`)

- **Fase 0 (keamanan akses)**: di produksi tanpa login semua API data menjawab 401. Uji lokal dua akun: file, laporan,
  presentasi, dan diagram milik akun lain menjawab 404 untuk baca, ubah, hapus, dan ekspor. API admin 403 untuk
  pengguna biasa. Halaman kosong `/tugas/admin694` bisa dibuka publik, tetapi datanya terlindungi (saran: redirect di server, belum disetujui).
- **Bug 1, permintaan AI terlalu besar** (`f6d69bc`): batas konteks dulu dihitung dari karakter, sedangkan gerbang AI menolak
  di 300.000 byte. Kini dihitung dalam byte, hasil alat lama diringkas bertingkat, ditolak = diringkas lalu diulang, dan run gagal
  bisa dilanjutkan dari langkah tersimpan dengan "lanjut". Tes DOCX 30 foto.
- **Bug 5, satu gambar hilang menggagalkan deck** (`c815eb6`): id gambar diperiksa saat slide ditulis dan sebelum deck diserahkan;
  gambar yang salah dilepas hanya dari slide itu.
- **Bug 3, nomor sub-bab DOCX**: sub-bab yang ditulis AI sebagai `##` atau bab sebagai `#` memecah penomoran. Tingkat
  heading kini ditetapkan kode (`src/lib/report/headings.ts`), draft lama diperbaiki saat diekspor.
- **Bug 2, sitasi dan data kosong**: `repairCitations`, `checkDraft`, `syncBibliography` di `generate-report.ts` (tanpa AI, tanpa
  migrasi). Diperiksa saat dirakit, setelah revisi, dan saat ekspor. Lihat K33.
- **Bug 4, editor PPT**: kartu, judul kartu, isi, bingkai, gambar, dan keterangan bergerak sebagai satu kelompok
  (`applyAdjustments` di `layout.ts`). Komposisi baru `portrait` dan `wide`, dipilih server dari rasio gambar untuk slide buatan AI.
  Koordinat dari AI dibuang; posisi pengguna bertahan bila komposisi dan gambarnya sama. Bentuk data lama tetap valid.
- **Batasan yang diketahui**: posisi manual di presentasi lama kini ikut menggeser kartunya, jadi tampilannya bisa sedikit berbeda.
  Tiga kartu di samping gambar potret memakai poin tanpa kartu pada template Denim dan Korporat bila judulnya dua baris.
  Gambar yang dipasang manual tidak mengubah komposisi otomatis.
- Verifikasi lokal: `npm test` 487/487, `tsc` bersih, `security:check` lulus, render 8 template dicek di browser.
  Belum diuji dengan AI sungguhan dan belum di produksi.
- Fase 2 (bug 6 sampai 11) ada di bagian 45.

## 45. Perbaikan bug keluhkampus.id, Fase 2 (brief pemilik 2026-12-31, DIKERJAKAN dan sudah di produksi, commit `7bd0f2c`)

- **Bug 6, kartu keluar slide** (`3aae188`): tinggi kartu dihitung dari ruang yang tersisa; isi yang tetap tidak muat pada 14 pt
  dipecah menjadi beberapa slide (`split-slides.ts`). Revisi AI tidak memecah slide.
- **Bug 7, hapus teks dan kartu** (`0895927`): tombol Hapus, tombol Delete/Backspace, dan Urungkan (Ctrl+Z). Kartu kosong dibuang saat disimpan.
- **Bug 8, logo di sampul** (`cb1ff07`): logo dikenali dari judul gambar dan dipindahkan ke tempat logo. Revisi AI bisa menghapus gambar.
- **Bug 9, gambar AI tanpa persetujuan** (`b376063`): lihat K34. Pemberitahuan "dipasang" hanya muncul bila gambar benar ada di slide yang
  tersimpan, dan gambar yang dihapus pengguna tidak dipasang lagi.
- **Bug 10, gambar dokumen** (`35168fc`): batas 12 gambar per dokumen menjadi 100 (PDF 60 halaman). AI membaca daftar 40 gambar per halaman
  lewat alat `listFigures`; pengguna memuat 12 gambar bertahap. Dokumen lama perlu diunggah ulang agar gambar sisanya terbaca.
- **Bug 11, DOCX sebelum ilustrasi selesai** (`10814c0`): chat menampilkan jumlah ilustrasi yang selesai, lalu DOCX lengkap dikirim otomatis
  (`figure-followup.ts`), paling lama 20 menit. Tombol DOCX menunggu paling lama 10 menit dan bisa dilewati.
- Verifikasi lokal: `npm test` 514/514, `tsc` bersih, `security:check` dan build lulus. Dicek di browser dengan akun uji lokal: tiga kartu di
  samping gambar, hapus/urungkan, simpan dengan kartu kosong, "Tanpa gambar AI" tersimpan, 45 gambar DOCX tampil, dan DOCX terkirim otomatis.
  Belum diuji dengan AI sungguhan. Editor belum dicek di layar HP.
- Tanpa migrasi database. Data lama tetap terbaca karena semua kolom baru opsional.
- Fase 3 dan pemeriksaan visual otomatis: lihat bagian 46.

## 46. Perbaikan bug keluhkampus.id, Fase 3 dan pemeriksaan visual (brief pemilik 2026-12-31, DIKERJAKAN dan sudah di produksi, commit `604b9a7`)

- **Bug 12, judul kartu panjang** (`5a815a3`): kapsul judul Penelitian Modern bertinggi tetap sehingga baris kedua biru di atas kartu biru.
  Judul mengecil sampai batas minimum lalu membungkus; ukurannya sama untuk satu baris kartu.
- **Bug 13, kontras** (`bd3a6ac`, `cab933c`): warna teks dihitung dari warna di belakangnya, minimal 4,5:1, di semua template
  (`legibility.ts`). Bila tidak ada satu warna yang cukup, teks diberi alas tipis berwarna slide.
- **Bug 14, Acak ulang dekorasi** (`7e82252`): tombol hanya mengubah kerutan tepi. Susunan kini disimpan di `design.decor` (opsional).
- **Bug 15, ekspor PPTX** (`dc7d498`): satu teks = satu paragraf dengan word wrap; minimum 14 pt, lihat K35 (`split-slides.ts`).
- **Bug 16, catatan sumber** (`6d21c8f`): baris "Sumber:" hanya ditulis bila sumbernya ada.
- **Bug 17, daftar presentasi** (`069820e`): kerangka selama dimuat; kegagalan memuat tidak disebut "belum ada presentasi".
- **Pemeriksaan visual** (`577a002`, `visual-check.ts`): teks tidak muat, objek keluar slide, tabrakan, kontras rendah, dan teks hilang.
  Lihat K36. Pemeriksaan memakai posisi dan ukuran huruf dari perender yang sama dengan pratinjau dan PPTX, bukan gambar piksel.
  Gambar AI yang dipasang setelah deck diterima tidak diperiksa ulang saat dipasang.
- Verifikasi lokal: `npm test` 534/534, `tsc`, `security:check`, dan build lulus. Tiga deck contoh dibuka di Microsoft PowerPoint dan pembungkusan
  barisnya sesuai. Di browser (akun uji lokal): kerangka daftar, acak dekorasi, dan unduhan PPTX. Belum diuji dengan AI sungguhan; editor
  belum dicek di layar HP.
- Tanpa migrasi database. Presentasi lama tetap terbuka; sebagian teksnya bisa berubah warna atau ukuran karena aturan kontras dan 14 pt.
- Setelah Fase 3: tombol "Coba lagi" saat proses AI Presentasi gagal (`00d25a7`), sudah di produksi.

## 47. Perbaikan AI Tugas (permintaan pemilik 2026-12-31, DIKERJAKAN, commit lokal, BELUM di-push)

Temuan dari riwayat chat produksi kelas A, B, dan C (hanya dibaca): 23 dari 42 balasan AI pada sesi rekap nilai adalah pesan gagal, dan
AI menyatakan nilai Tugas 3 kelas A lengkap 28/28 padahal di database 20/28.

- **Batas tool**: panggilan ke-5 dan seterusnya dalam satu langkah dijawab "Batas pemanggilan tool tercapai", sehingga AI berhenti setelah 4 nilai.
  Kini kelebihan dinyatakan ditunda dan dipanggil lagi. Batas khusus Tugas lihat K38 (`runLimits`); Laporan, Presentasi, dan Diagram tetap.
- **Gangguan layanan**: Tugas mencoba 6 kali dengan jeda (dulu 3 kali tanpa jeda). Waktu habis karena sisa segmen pendek tidak dihitung gangguan.
- **Lanjutan**: proses yang gagal atau menunggu jawaban diteruskan dari langkah tersimpan (maksimal 24 jam), bukan mulai baru dari teks chat.
  Jawaban AI yang meminta "ketik lanjut" diteruskan sendiri selama ada kemajuan (`continueInstead`).
- **Izin menyimpan** (`grading.ts`): dibaca dari pesan admin di tabel chat, bukan dari riwayat kerja AI. "Simpan semua" dan "penilaiannya" dikenali;
  "jangan simpan nilai dulu" menutup izin.
- **Jumlah tersimpan**: status dari database dikirim ke AI di setiap langkah dan ditulis di akhir jawaban (`finalizeReply`).
- **Kelas besar** (`paging.ts`): listSubmissions, listStudents, listMissing, dan rekapNilai dibagi per halaman (`offset`), tidak lagi terpotong 14.000 karakter.
- Verifikasi lokal: seluruh `npm test`, `tsc`, `eslint`, `security:check`, dan build lulus; AI dan database memakai tiruan.
- Belum terbukti: penyebab pasti gangguan layanan AI (log server belum dicek). Belum diuji dengan AI sungguhan. Tanpa migrasi database.
