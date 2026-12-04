/** Contoh diagram realistis (sistem pengaduan kampus) untuk uji keterbacaan cetak. */
import type { CompactSpec } from "../../src/lib/uml/pipeline.ts";
import type { DiagramType } from "../../src/lib/types/diagram.ts";

export interface Sample { key: string; title: string; type: DiagramType; spec: CompactSpec }

const flowLogin: CompactSpec = {
  title: "Flowchart Login",
  steps: [
    { id: "s", type: "start", text: "Mulai", next: "buka" },
    { id: "buka", type: "process", text: "Buka halaman login", next: "isi" },
    { id: "isi", type: "process", text: "Isi email dan kata sandi", next: "kirim" },
    { id: "kirim", type: "process", text: "Tekan tombol Masuk", next: "cek" },
    { id: "cek", type: "decision", text: "Data akun valid?", yes: "sesi", no: "pesan" },
    { id: "pesan", type: "process", text: "Tampilkan pesan email atau sandi salah", next: "isi" },
    { id: "sesi", type: "process", text: "Buat sesi pengguna", next: "dash" },
    { id: "dash", type: "process", text: "Tampilkan dashboard", next: "e" },
    { id: "e", type: "end", text: "Selesai" },
  ],
};

const flowBesar: CompactSpec = {
  title: "Flowchart Pengaduan Lengkap",
  steps: [
    { id: "s", type: "start", text: "Mulai", next: "login" },
    { id: "login", type: "process", text: "Mahasiswa login ke sistem", next: "menu" },
    { id: "menu", type: "process", text: "Pilih menu Buat Pengaduan", next: "form" },
    { id: "form", type: "process", text: "Isi judul, kategori, dan isi pengaduan", next: "lampir" },
    { id: "lampir", type: "decision", text: "Ada bukti foto?", yes: "unggah", no: "kirim" },
    { id: "unggah", type: "process", text: "Unggah foto bukti", next: "kirim" },
    { id: "kirim", type: "process", text: "Kirim pengaduan", next: "valid" },
    { id: "valid", type: "decision", text: "Data lengkap?", yes: "simpan", no: "form" },
    { id: "simpan", type: "process", text: "Simpan pengaduan dengan status Menunggu", next: "notif" },
    { id: "notif", type: "process", text: "Kirim notifikasi ke admin fakultas", next: "tinjau" },
    { id: "tinjau", type: "process", text: "Admin meninjau pengaduan", next: "layak" },
    { id: "layak", type: "decision", text: "Pengaduan layak diproses?", yes: "teruskan", no: "tolak" },
    { id: "tolak", type: "process", text: "Ubah status menjadi Ditolak beserta alasan", next: "kabar" },
    { id: "teruskan", type: "process", text: "Teruskan ke unit terkait", next: "tindak" },
    { id: "tindak", type: "process", text: "Unit menindaklanjuti pengaduan", next: "selesai" },
    { id: "selesai", type: "process", text: "Ubah status menjadi Selesai", next: "kabar" },
    { id: "kabar", type: "process", text: "Kirim kabar status ke mahasiswa", next: "e" },
    { id: "e", type: "end", text: "Selesai" },
  ],
};

const actLogin: CompactSpec = {
  title: "Activity Diagram Membuat Pengaduan",
  lanes: ["Mahasiswa", "Sistem"],
  steps: [
    { id: "s", lane: "Mahasiswa", type: "start", text: "Mulai", next: "buka" },
    { id: "buka", lane: "Mahasiswa", type: "activity", text: "Membuka form pengaduan", next: "tampil" },
    { id: "tampil", lane: "Sistem", type: "activity", text: "Menampilkan form dan kategori", next: "isi" },
    { id: "isi", lane: "Mahasiswa", type: "activity", text: "Mengisi data pengaduan", next: "kirim" },
    { id: "kirim", lane: "Mahasiswa", type: "activity", text: "Menekan tombol Kirim", next: "cek" },
    { id: "cek", lane: "Sistem", type: "decision", text: "Data lengkap?", yes: "simpan", no: "salah" },
    { id: "salah", lane: "Sistem", type: "activity", text: "Menampilkan pesan kesalahan", next: "isi" },
    { id: "simpan", lane: "Sistem", type: "activity", text: "Menyimpan pengaduan", next: "nomor" },
    { id: "nomor", lane: "Sistem", type: "activity", text: "Menampilkan nomor tiket", next: "lihat" },
    { id: "lihat", lane: "Mahasiswa", type: "activity", text: "Melihat nomor tiket", next: "e" },
    { id: "e", lane: "Mahasiswa", type: "end", text: "Selesai" },
  ],
};

const actBesar: CompactSpec = {
  title: "Activity Diagram Penanganan Pengaduan",
  lanes: ["Mahasiswa", "Sistem", "Admin"],
  steps: [
    { id: "s", lane: "Mahasiswa", type: "start", text: "Mulai", next: "kirim" },
    { id: "kirim", lane: "Mahasiswa", type: "activity", text: "Mengirim pengaduan", next: "simpan" },
    { id: "simpan", lane: "Sistem", type: "activity", text: "Menyimpan pengaduan", next: "notif" },
    { id: "notif", lane: "Sistem", type: "activity", text: "Mengirim notifikasi ke admin", next: "buka" },
    { id: "buka", lane: "Admin", type: "activity", text: "Membuka daftar pengaduan", next: "baca" },
    { id: "baca", lane: "Admin", type: "activity", text: "Membaca detail pengaduan", next: "layak" },
    { id: "layak", lane: "Admin", type: "decision", text: "Layak diproses?", yes: "proses", no: "alasan" },
    { id: "alasan", lane: "Admin", type: "activity", text: "Menulis alasan penolakan", next: "tolak" },
    { id: "tolak", lane: "Sistem", type: "activity", text: "Mengubah status Ditolak", next: "kabar" },
    { id: "proses", lane: "Admin", type: "activity", text: "Menugaskan unit terkait", next: "status" },
    { id: "status", lane: "Sistem", type: "activity", text: "Mengubah status Diproses", next: "tindak" },
    { id: "tindak", lane: "Admin", type: "activity", text: "Mencatat hasil tindak lanjut", next: "tutup" },
    { id: "tutup", lane: "Sistem", type: "activity", text: "Mengubah status Selesai", next: "kabar" },
    { id: "kabar", lane: "Sistem", type: "activity", text: "Mengirim kabar ke mahasiswa", next: "lihat" },
    { id: "lihat", lane: "Mahasiswa", type: "activity", text: "Melihat status pengaduan", next: "puas" },
    { id: "puas", lane: "Mahasiswa", type: "decision", text: "Puas dengan hasil?", yes: "nilai", no: "banding" },
    { id: "banding", lane: "Mahasiswa", type: "activity", text: "Mengajukan banding", next: "simpan" },
    { id: "nilai", lane: "Mahasiswa", type: "activity", text: "Memberi penilaian", next: "e" },
    { id: "e", lane: "Mahasiswa", type: "end", text: "Selesai" },
  ],
};

const ucSedang: CompactSpec = {
  title: "Use Case Diagram Sistem Pengaduan",
  actors: [{ id: "mhs", name: "Mahasiswa", side: "left" }, { id: "adm", name: "Admin Fakultas", side: "right" }],
  usecases: [
    { id: "u1", text: "Login", actors: ["mhs", "adm"] },
    { id: "u2", text: "Membuat pengaduan", actors: ["mhs"] },
    { id: "u3", text: "Melihat status pengaduan", actors: ["mhs"] },
    { id: "u4", text: "Memberi penilaian layanan", actors: ["mhs"] },
    { id: "u5", text: "Meninjau pengaduan", actors: ["adm"] },
    { id: "u6", text: "Mengubah status pengaduan", actors: ["adm"] },
    { id: "u7", text: "Melihat laporan bulanan", actors: ["adm"] },
  ],
};

const ucBesar: CompactSpec = {
  title: "Use Case Diagram Sistem Pengaduan Lengkap",
  actors: [
    { id: "mhs", name: "Mahasiswa", side: "left" },
    { id: "dsn", name: "Dosen", side: "left" },
    { id: "adm", name: "Admin Fakultas", side: "right" },
    { id: "unit", name: "Unit Layanan", side: "right" },
  ],
  usecases: [
    { id: "u1", text: "Login", actors: ["mhs", "dsn", "adm", "unit"] },
    { id: "u2", text: "Membuat pengaduan", actors: ["mhs", "dsn"] },
    { id: "u3", text: "Mengunggah bukti foto", actors: ["mhs", "dsn"] },
    { id: "u4", text: "Melihat status pengaduan", actors: ["mhs", "dsn"] },
    { id: "u5", text: "Memberi penilaian layanan", actors: ["mhs"] },
    { id: "u6", text: "Mengajukan banding", actors: ["mhs"] },
    { id: "u7", text: "Meninjau pengaduan", actors: ["adm"] },
    { id: "u8", text: "Menugaskan unit terkait", actors: ["adm"] },
    { id: "u9", text: "Mencatat tindak lanjut", actors: ["unit"] },
    { id: "u10", text: "Mengubah status pengaduan", actors: ["adm", "unit"] },
    { id: "u11", text: "Mengelola kategori", actors: ["adm"] },
    { id: "u12", text: "Melihat laporan bulanan", actors: ["adm"] },
  ],
};

const seqSedang: CompactSpec = {
  title: "Sequence Diagram Login",
  participants: [
    { id: "mhs", name: "Mahasiswa", kind: "actor" },
    { id: "ui", name: "Halaman Login", kind: "boundary" },
    { id: "auth", name: "AuthController", kind: "control" },
    { id: "db", name: "Database", kind: "database" },
  ],
  messages: [
    { from: "mhs", to: "ui", text: "Isi email dan sandi" },
    { from: "ui", to: "auth", text: "kirimLogin(email, sandi)" },
    { from: "auth", to: "db", text: "cariAkun(email)" },
    { from: "db", to: "auth", text: "data akun", kind: "return" },
    { from: "auth", to: "auth", text: "cocokkanSandi()" },
    { from: "auth", to: "ui", text: "sesi berhasil dibuat", kind: "return" },
    { from: "ui", to: "mhs", text: "tampilkan dashboard", kind: "return" },
    { from: "auth", to: "ui", text: "pesan sandi salah", kind: "return" },
  ],
  activations: [{ participant: "auth", from: 2, to: 8 }],
  fragments: [{ kind: "alt", from: 6, to: 8, participants: ["mhs", "ui", "auth"], operands: [{ from: 6, guard: "sandi cocok" }, { from: 8, guard: "sandi salah" }] }],
};

const seqBesar: CompactSpec = {
  title: "Sequence Diagram Membuat Pengaduan",
  participants: [
    { id: "mhs", name: "Mahasiswa", kind: "actor" },
    { id: "ui", name: "Form Pengaduan", kind: "boundary" },
    { id: "ctl", name: "PengaduanController", kind: "control" },
    { id: "file", name: "Penyimpanan File", kind: "entity" },
    { id: "db", name: "Database", kind: "database" },
    { id: "notif", name: "Layanan Notifikasi", kind: "control" },
  ],
  messages: [
    { from: "mhs", to: "ui", text: "Buka form pengaduan" },
    { from: "ui", to: "ctl", text: "ambilKategori()" },
    { from: "ctl", to: "db", text: "SELECT kategori" },
    { from: "db", to: "ctl", text: "daftar kategori", kind: "return" },
    { from: "ctl", to: "ui", text: "tampilkan form", kind: "return" },
    { from: "mhs", to: "ui", text: "Isi data dan pilih foto" },
    { from: "ui", to: "ctl", text: "kirimPengaduan(data, foto)" },
    { from: "ctl", to: "ctl", text: "validasiData()" },
    { from: "ctl", to: "file", text: "simpanFoto(foto)" },
    { from: "file", to: "ctl", text: "alamat foto", kind: "return" },
    { from: "ctl", to: "db", text: "INSERT pengaduan" },
    { from: "db", to: "ctl", text: "id pengaduan", kind: "return" },
    { from: "ctl", to: "notif", text: "kabariAdmin(id)", kind: "async" },
    { from: "ctl", to: "ui", text: "nomor tiket", kind: "return" },
    { from: "ui", to: "mhs", text: "Tampilkan nomor tiket", kind: "return" },
    { from: "notif", to: "notif", text: "kirimEmail()" },
  ],
  activations: [{ participant: "ctl", from: 2, to: 5 }, { participant: "ctl", from: 7, to: 14 }],
};

const cls = (id: string, name: string, attributes: string[], operations: string[]) => ({ id, name, kind: "class" as const, attributes, operations });
const classSedang: CompactSpec = {
  title: "Class Diagram Sistem Pengaduan",
  elements: [
    cls("user", "Pengguna", ["- id: int", "- nama: String", "- email: String", "- peran: String"], ["+ login(): boolean", "+ logout(): void"]),
    cls("mhs", "Mahasiswa", ["- nim: String", "- prodi: String"], ["+ buatPengaduan(): Pengaduan"]),
    cls("adm", "Admin", ["- fakultas: String"], ["+ tinjau(p: Pengaduan): void"]),
    cls("pgd", "Pengaduan", ["- id: int", "- judul: String", "- isi: String", "- status: String", "- tanggal: Date"], ["+ ubahStatus(s: String): void"]),
    cls("kat", "Kategori", ["- id: int", "- nama: String"], ["+ daftar(): List"]),
    cls("bukti", "Bukti", ["- id: int", "- alamatFile: String"], ["+ unggah(): void"]),
  ],
  relations: [
    { from: "mhs", to: "user", kind: "inheritance" },
    { from: "adm", to: "user", kind: "inheritance" },
    { from: "mhs", to: "pgd", kind: "association", fromCardinality: "1", toCardinality: "0..*", label: "membuat" },
    { from: "pgd", to: "kat", kind: "association", fromCardinality: "0..*", toCardinality: "1" },
    { from: "pgd", to: "bukti", kind: "composition", fromCardinality: "1", toCardinality: "0..*" },
    { from: "adm", to: "pgd", kind: "association", label: "meninjau" },
  ],
};

const classBesar: CompactSpec = {
  title: "Class Diagram Sistem Pengaduan Lengkap",
  elements: [
    ...classSedang.elements!,
    cls("unit", "UnitLayanan", ["- id: int", "- nama: String", "- email: String"], ["+ tindakLanjut(): void"]),
    cls("tl", "TindakLanjut", ["- id: int", "- catatan: String", "- tanggal: Date"], ["+ simpan(): void"]),
    cls("nilai", "Penilaian", ["- id: int", "- skor: int", "- komentar: String"], ["+ kirim(): void"]),
    cls("notif", "Notifikasi", ["- id: int", "- pesan: String", "- dibaca: boolean"], ["+ tandaiDibaca(): void"]),
    cls("banding", "Banding", ["- id: int", "- alasan: String"], ["+ ajukan(): void"]),
    cls("log", "RiwayatStatus", ["- id: int", "- status: String", "- waktu: Date"], ["+ catat(): void"]),
  ],
  relations: [
    ...classSedang.relations!,
    { from: "unit", to: "tl", kind: "association", fromCardinality: "1", toCardinality: "0..*" },
    { from: "pgd", to: "tl", kind: "aggregation", fromCardinality: "1", toCardinality: "0..*" },
    { from: "pgd", to: "nilai", kind: "composition", fromCardinality: "1", toCardinality: "0..1" },
    { from: "user", to: "notif", kind: "association", fromCardinality: "1", toCardinality: "0..*" },
    { from: "pgd", to: "banding", kind: "composition", fromCardinality: "1", toCardinality: "0..*" },
    { from: "pgd", to: "log", kind: "composition", fromCardinality: "1", toCardinality: "1..*" },
  ],
};

const st = (id: string, name: string, kind: "state" | "initial" | "final" = "state") => ({ id, name, kind });
const state: CompactSpec = {
  title: "State Diagram Status Pengaduan",
  elements: [st("i", "Awal", "initial"), st("draf", "Draf"), st("tunggu", "Menunggu"), st("proses", "Diproses"), st("tolak", "Ditolak"), st("selesai", "Selesai"), st("f", "Akhir", "final")],
  relations: [
    { from: "i", to: "draf", kind: "transition" },
    { from: "draf", to: "tunggu", kind: "transition", label: "kirim" },
    { from: "tunggu", to: "proses", kind: "transition", label: "disetujui admin" },
    { from: "tunggu", to: "tolak", kind: "transition", label: "ditolak admin" },
    { from: "proses", to: "selesai", kind: "transition", label: "tindak lanjut selesai" },
    { from: "selesai", to: "proses", kind: "transition", label: "banding" },
    { from: "tolak", to: "f", kind: "transition" },
    { from: "selesai", to: "f", kind: "transition", label: "dinilai" },
  ],
};

const ent = (id: string, name: string, attributes: string[]) => ({ id, name, kind: "entity" as const, attributes });
const erdSedang: CompactSpec = {
  title: "ERD Sistem Pengaduan",
  elements: [
    ent("users", "users", ["PK id", "nama", "email", "peran"]),
    ent("pengaduan", "pengaduan", ["PK id", "FK user_id", "FK kategori_id", "judul", "status", "created_at"]),
    ent("kategori", "kategori", ["PK id", "nama"]),
    ent("bukti", "bukti", ["PK id", "FK pengaduan_id", "path_file"]),
    ent("tl", "tindak_lanjut", ["PK id", "FK pengaduan_id", "FK unit_id", "catatan"]),
    ent("unit", "unit_layanan", ["PK id", "nama", "email"]),
  ],
  relations: [
    { from: "users", to: "pengaduan", fromCardinality: "1", toCardinality: "N", label: "membuat" },
    { from: "kategori", to: "pengaduan", fromCardinality: "1", toCardinality: "N" },
    { from: "pengaduan", to: "bukti", fromCardinality: "1", toCardinality: "N" },
    { from: "pengaduan", to: "tl", fromCardinality: "1", toCardinality: "N" },
    { from: "unit", to: "tl", fromCardinality: "1", toCardinality: "N" },
  ],
};

const erdBesar: CompactSpec = {
  title: "ERD Sistem Pengaduan Lengkap",
  elements: [
    ...erdSedang.elements!,
    ent("fak", "fakultas", ["PK id", "nama"]),
    ent("prodi", "prodi", ["PK id", "FK fakultas_id", "nama"]),
    ent("mhs", "mahasiswa", ["PK nim", "FK user_id", "FK prodi_id"]),
    ent("nilai", "penilaian", ["PK id", "FK pengaduan_id", "skor", "komentar"]),
    ent("notif", "notifikasi", ["PK id", "FK user_id", "pesan", "dibaca"]),
    ent("log", "riwayat_status", ["PK id", "FK pengaduan_id", "status", "waktu"]),
    ent("banding", "banding", ["PK id", "FK pengaduan_id", "alasan"]),
    ent("sesi", "sesi_login", ["PK id", "FK user_id", "kedaluwarsa"]),
  ],
  relations: [
    ...erdSedang.relations!,
    { from: "fak", to: "prodi", fromCardinality: "1", toCardinality: "N" },
    { from: "prodi", to: "mhs", fromCardinality: "1", toCardinality: "N" },
    { from: "users", to: "mhs", fromCardinality: "1", toCardinality: "1" },
    { from: "pengaduan", to: "nilai", fromCardinality: "1", toCardinality: "1" },
    { from: "users", to: "notif", fromCardinality: "1", toCardinality: "N" },
    { from: "pengaduan", to: "log", fromCardinality: "1", toCardinality: "N" },
    { from: "pengaduan", to: "banding", fromCardinality: "1", toCardinality: "N" },
    { from: "users", to: "sesi", fromCardinality: "1", toCardinality: "N" },
  ],
};

const component: CompactSpec = {
  title: "Component Diagram Sistem Pengaduan",
  elements: [
    { id: "web", name: "Aplikasi Web", kind: "component" },
    { id: "api", name: "API Pengaduan", kind: "component" },
    { id: "iapi", name: "REST API", kind: "interface" },
    { id: "auth", name: "Modul Autentikasi", kind: "component" },
    { id: "notif", name: "Modul Notifikasi", kind: "component" },
    { id: "store", name: "Penyimpanan File", kind: "component" },
    { id: "db", name: "Basis Data", kind: "component" },
  ],
  relations: [
    { from: "api", to: "iapi", kind: "realization" },
    { from: "web", to: "iapi", kind: "dependency" },
    { from: "api", to: "auth", kind: "dependency" },
    { from: "api", to: "notif", kind: "dependency" },
    { from: "api", to: "store", kind: "dependency" },
    { from: "api", to: "db", kind: "dependency" },
  ],
};

const deployment: CompactSpec = {
  title: "Deployment Diagram Sistem Pengaduan",
  elements: [
    { id: "hp", name: "Perangkat Pengguna", kind: "device" },
    { id: "browser", name: "Peramban Web", kind: "execution", parent: "hp" },
    { id: "server", name: "Server Hosting", kind: "device" },
    { id: "node", name: "Node.js", kind: "execution", parent: "server" },
    { id: "app", name: "aplikasi.zip", kind: "artifact", parent: "node" },
    { id: "dbs", name: "Server Basis Data", kind: "device" },
    { id: "pg", name: "PostgreSQL", kind: "execution", parent: "dbs" },
  ],
  relations: [
    { from: "hp", to: "server", kind: "communication", label: "HTTPS" },
    { from: "server", to: "dbs", kind: "communication", label: "TCP 5432" },
  ],
};

export const SAMPLES: Sample[] = [
  { key: "flow-sedang", title: "Flowchart Login", type: "flowchart", spec: flowLogin },
  { key: "flow-besar", title: "Flowchart Pengaduan Lengkap", type: "flowchart", spec: flowBesar },
  { key: "act-sedang", title: "Activity Diagram Membuat Pengaduan", type: "activity", spec: actLogin },
  { key: "act-besar", title: "Activity Diagram Penanganan Pengaduan", type: "activity", spec: actBesar },
  { key: "uc-sedang", title: "Use Case Diagram Sistem Pengaduan", type: "usecase", spec: ucSedang },
  { key: "uc-besar", title: "Use Case Diagram Sistem Pengaduan Lengkap", type: "usecase", spec: ucBesar },
  { key: "seq-sedang", title: "Sequence Diagram Login", type: "sequence", spec: seqSedang },
  { key: "seq-besar", title: "Sequence Diagram Membuat Pengaduan", type: "sequence", spec: seqBesar },
  { key: "class-sedang", title: "Class Diagram Sistem Pengaduan", type: "class", spec: classSedang },
  { key: "class-besar", title: "Class Diagram Sistem Pengaduan Lengkap", type: "class", spec: classBesar },
  { key: "state", title: "State Diagram Status Pengaduan", type: "state", spec: state },
  { key: "erd-sedang", title: "ERD Sistem Pengaduan", type: "erd", spec: erdSedang },
  { key: "erd-besar", title: "ERD Sistem Pengaduan Lengkap", type: "erd", spec: erdBesar },
  { key: "component", title: "Component Diagram Sistem Pengaduan", type: "component", spec: component },
  { key: "deployment", title: "Deployment Diagram Sistem Pengaduan", type: "deployment", spec: deployment },
];
