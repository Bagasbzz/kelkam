"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Copy, Download, FileImage, ImagePlus, Loader2, MessagesSquare, Palette, PencilLine, Play, Plus, Presentation, Save, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { authenticatedFetch, useAuth } from "@/components/AuthProvider";
import { describeRunStatus, fetchActiveRun, followRun, isRunLive, type AgentEvent, type AgentRunPublic } from "@/lib/client/agent-run";
import { getErrorMessage } from "@/lib/errors";
import { deckSchema, DESIGN_LAYOUT_IDS, LAYOUT_IDS, slideAnimation, type AnimationPreset, type PresentationDeck, type PresentationSlide } from "@/lib/presentation/model";
import { renderSlideSvg } from "@/lib/presentation/layout";
import { SHOWS_ART, withoutArt } from "@/lib/presentation/image-layout";
import { canRemove, removeObject, withoutEmptyBody } from "@/lib/presentation/edit-ops";
import { sceneFor } from "@/lib/presentation/design";
import { splitForExport } from "@/lib/presentation/split-slides";
import { imageHref } from "@/lib/presentation/assets";
import { documentFigures, figureDisplayCaption, figureSlideTitle, type DocumentFigure } from "@/lib/presentation/document-figures";
import type { AiImagePreference } from "@/lib/presentation/ai-images";
import { applyTemplate, currentTemplate, shuffleDecor, type KitTemplate } from "@/lib/presentation/sample-deck";
import { CATALOG_PAIR_IDS, FONT_PAIRS, type FontPairId } from "@/lib/presentation/fonts";
import PresentationChat, { type ChatMessage } from "./PresentationChat";
import PresentationPlanPanel, { FIGURES_PER_PAGE, type ArtJob, type ArtPlacement, type ChatMaterial, type ChatPlan, type ChatSource } from "./PresentationPlanPanel";
import SlideCanvas, { TARGET_LABELS, type EditTarget } from "./SlideCanvas";
import SlidePlayer from "./SlidePlayer";
import TemplateGallery from "./TemplateGallery";
import { useDeckHistory } from "./useDeckHistory";
import VisualControls from "./VisualControls";
import styles from "./presentation.module.css";
import "./fonts.css";
import GuidedTour from "@/components/ui/GuidedTour";
import { PRESENTASI_TOUR } from "@/lib/client/tours";

interface Summary { id: string; title: string; revision: number; updatedAt: string }
interface Project {
  id: string; revision: number; deck: PresentationDeck;
  history: { revision: number; title: string; createdAt: string }[];
  proposal?: { runId: string; baseRevision: number; deck: PresentationDeck } | null;
  chat?: { messages: ChatMessage[] }; materials?: ChatMaterial[]; plan?: ChatPlan | null; source?: ChatSource | null; aiImages?: AiImagePreference;
}
const LAYOUT_LABELS: Record<PresentationSlide["layout"], string> = {
  title: "Pembuka", split: "Sorotan", cards: "Kartu gagasan", timeline: "Alur", statement: "Pesan besar",
  cover: "Sampul", section: "Pembatas bagian", agenda: "Agenda", bullets: "Poin", photo: "Foto besar", quote: "Kutipan",
  stats: "Angka penting", process: "Tahapan", compare: "Perbandingan", figure: "Gambar atau diagram", portrait: "Gambar potret", wide: "Gambar lebar", closing: "Penutup",
};
/** Gambar dihapus: bingkainya ikut hilang. Komposisi diganti: posisi manual dari komposisi lama tidak dipakai. */
function mergeSlide(item: PresentationSlide, patch: Partial<PresentationSlide>): PresentationSlide {
  if ("art" in patch && !patch.art && item.art) return withoutArt({ ...item, ...patch, art: item.art });
  const next = { ...item, ...patch };
  if (patch.layout && patch.layout !== item.layout && !patch.adjustments) delete next.adjustments;
  return next;
}
/** Komposisi template baru (kit); layout lama dipetakan ke padanannya saat ditampilkan. */
const KIT_LAYOUTS = [...DESIGN_LAYOUT_IDS.slice(0, 4), "cards", ...DESIGN_LAYOUT_IDS.slice(4)] as const;
const LEGACY_TO_KIT: Partial<Record<PresentationSlide["layout"], PresentationSlide["layout"]>> = { title: "cover", split: "bullets", timeline: "process", statement: "quote" };
const RETRY_MESSAGE = "Coba lagi permintaan terakhir saya. Proses sebelumnya terhenti karena gangguan.";

const AI_IMAGE_NOTE: Record<AiImagePreference, string> = {
  ask: "Tidak ada gambar AI yang dibuat tanpa persetujuan Anda.",
  auto: "Gambar AI dibuat setelah Anda menggunakan hasil ini, sesuai pilihan Buat otomatis.",
  off: "Presentasi ini tidak memakai gambar AI.",
};
/** Pemberitahuan setelah hasil dipakai, sesuai keadaan sebenarnya. */
function acceptNotice(project: Project) {
  const images = project.plan?.images ?? [];
  const running = images.filter((image) => image.jobId && !project.deck.slides.find((item) => item.id === image.slideId)?.art).length;
  if (project.aiImages === "auto") return running ? `Hasil diterapkan. ${running} gambar AI sedang dibuat dan dipasang bila selesai.` : "Hasil diterapkan. Tidak ada gambar AI yang dibuat.";
  const waiting = images.filter((image) => !image.jobId).length;
  return waiting && project.aiImages !== "off" ? `Hasil diterapkan. Ada ${waiting} usulan gambar AI di panel Rencana. Gambar baru dibuat setelah Anda menekan tombolnya.` : "Hasil diterapkan.";
}

async function api<T>(url: string, body?: unknown, method = "POST", signal?: AbortSignal): Promise<T> {
  const response = await authenticatedFetch(url, {
    method: body === undefined && method === "POST" ? "GET" : method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store", signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(data?.error || `Permintaan gagal (${response.status}).`);
  return data as T;
}

function Preview({ deck, index }: { deck: PresentationDeck; index: number }) {
  const slide = deck.slides[index];
  return <div className={styles.mini} role="img" aria-label={`Slide ${index + 1}: ${slide.title}`} dangerouslySetInnerHTML={{ __html: renderSlideSvg(sceneFor(deck, index)) }} />;
}

export default function PresentationWorkspace() {
  const { user, loading, openLoginModal } = useAuth();
  if (loading) return <div className={styles.loading}><Loader2 className="animate-spin" /> Memuat presentasi...</div>;
  if (!user) return <main className={styles.landing}><header className={styles.simpleHero}><div className={styles.heroIcon}><Presentation size={30} aria-hidden="true" /></div><p className={styles.kicker}>PRESENTASI AI</p><h1>Buat presentasi dengan AI</h1><p>Susun bahan menjadi slide dengan desain yang rapi dan beragam. Edit teks, gambar, dan tata letak, lalu unduh sebagai PowerPoint yang tetap dapat diedit.</p><button className={styles.primary} onClick={openLoginModal}>Masuk untuk membuat presentasi</button></header></main>;
  return <PresentationLibrary key={user.id} owner={user.id} />;
}

function PresentationLibrary({ owner }: { owner: string }) {
  /** null: daftar belum diketahui (masih dimuat atau gagal dimuat), berbeda dari daftar yang memang kosong. */
  const [projects, setProjects] = useState<Summary[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [project, setProject] = useState<Project | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const creating = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    api<{ projects: Summary[] }>("/api/presentasi", undefined, "GET", controller.signal).then((data) => setProjects(data.projects)).catch((e) => { if (!controller.signal.aborted) { setListFailed(true); setError(getErrorMessage(e)); } });
    return () => controller.abort();
  }, [owner]);
  // Tautan dari Laporan: /presentasi?proyek=<id> membuka proyek yang baru dibuat.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("proyek");
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    const controller = new AbortController();
    api<{ project: Project }>(`/api/presentasi/${id}`, undefined, "GET", controller.signal)
      .then((data) => { window.history.replaceState(null, "", window.location.pathname); setProject(data.project); })
      .catch((e) => { if (!controller.signal.aborted) setError(getErrorMessage(e)); });
    return () => controller.abort();
  }, [owner]);

  /** Proyek baru dimulai kosong; seluruh isi disusun lewat chat dengan AI. */
  async function create() {
    if (creating.current) return;
    creating.current = true; setBusy(true); setError("");
    try { setProject((await api<{ project: Project }>("/api/presentasi", { theme: "editorial" })).project); }
    catch (e) { setError(getErrorMessage(e)); }
    finally { creating.current = false; setBusy(false); }
  }

  async function refresh() {
    setListFailed(false); setError("");
    try { setProjects((await api<{ projects: Summary[] }>("/api/presentasi")).projects); }
    catch (e) { setListFailed(true); setError(getErrorMessage(e)); }
  }

  async function close() {
    setProject(null);
    await refresh();
  }
  if (project) return <DeckEditor key={project.id} initial={project} onClose={close} />;
  return <main className={styles.landing}>
    <GuidedTour id="presentasi" steps={PRESENTASI_TOUR} />
    <header className={styles.simpleHero}><div className={styles.heroIcon}><Presentation size={30} aria-hidden="true" /></div><p className={styles.kicker}>PRESENTASI AI</p><h1>Buat presentasi dengan AI</h1><p>Lampirkan dokumen atau mulai dari laporan Anda, lalu diskusikan kebutuhannya dengan AI. AI menyusun isi dan desain slide, dan hasilnya dapat diedit serta diunduh sebagai PowerPoint.</p><div className={styles.featureList}><span>Desain slide beragam</span><span>Teks dan gambar dapat diedit</span><span>Unduh PPTX</span></div><button data-tour="ppt-mulai" className={styles.uploadStart} disabled={busy} onClick={() => void create()}><Plus size={26} /><strong>Buat presentasi</strong><span>Diskusikan kebutuhan dengan AI, lampirkan dokumen, atau mulai dari Laporan Anda</span></button><small>Setiap pesan ke AI dan setiap gambar yang Anda setujui menggunakan kuota AI akun Anda.</small></header>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <section><div className={styles.sectionHeading}><h2>Presentasi tersimpan</h2>{projects && <span>{projects.length} presentasi</span>}</div><div className={styles.projects} aria-busy={!projects && !listFailed}>{!projects && !listFailed && <>
      <span className={styles.srOnly} role="status">Memuat daftar presentasi...</span>
      {[0, 1, 2].map((n) => <div key={n} className={`${styles.project} ${styles.skeleton}`} aria-hidden="true"><i /><i /><i /></div>)}
    </>}{!projects && listFailed && <p className={styles.empty}>Daftar presentasi belum dapat dimuat. <button className={styles.textAction} onClick={() => void refresh()}>Muat ulang daftar</button></p>}{projects?.map((item) => <button className={styles.project} key={item.id} disabled={busy} onClick={async () => { setBusy(true); setError(""); try { setProject((await api<{ project: Project }>(`/api/presentasi/${item.id}`)).project); } catch (e) { setError(getErrorMessage(e)); } finally { setBusy(false); } }}><span className={styles.projectMark}><Presentation size={24} aria-hidden="true" /></span><strong>{item.title}</strong><span>{new Date(item.updatedAt).toLocaleDateString("id-ID")}</span></button>)}{projects?.length === 0 && <p className={styles.empty}>Belum ada presentasi tersimpan. Pilih Buat presentasi untuk memulai.</p>}</div></section>
  </main>;
}

function DeckEditor({ initial, onClose }: { initial: Project; onClose: () => void }) {
  const [project, setProject] = useState(initial);
  const { deck, setDeck, resetDeck, undoDeck, canUndo } = useDeckHistory(initial.deck);
  const [selected, setSelected] = useState(0);
  const [target, setTarget] = useState<EditTarget | null>("title");
  // Every project opens in the conversation, the way Laporan does; the editor is one click away.
  const [view, setView] = useState<"chat" | "edit">("chat");
  const [panel, setPanel] = useState<"edit" | "design" | "history">("edit");
  const [busy, setBusy] = useState(false);
  const [assetBusy, setAssetBusy] = useState(false);
  const busyRef = useRef(false);
  const [checkingRun, setCheckingRun] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [run, setRun] = useState<AgentRunPublic | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [startedAt, setStartedAt] = useState(0);
  const [lastBeatAt, setLastBeatAt] = useState(0);
  const [pendingUser, setPendingUser] = useState<ChatMessage | null>(null);
  const [instruction, setInstruction] = useState("");
  const [preserve, setPreserve] = useState<"content" | "design" | "none">("content");
  const [showProposal, setShowProposal] = useState(!!initial.proposal);
  const [playing, setPlaying] = useState(false);
  const [gallery, setGallery] = useState<null | { mode: "start" | "change"; initial?: string }>(null);
  const [pickingFigure, setPickingFigure] = useState(false);
  const [figureLimit, setFigureLimit] = useState(FIGURES_PER_PAGE);
  const fileInput = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const dirty = JSON.stringify(deck) !== JSON.stringify(project.deck);
  const root = `/api/presentasi/${project.id}`;
  const activeDeck = showProposal && project.proposal ? project.proposal.deck : deck;
  const index = Math.min(selected, activeDeck.slides.length - 1);
  const slide = activeDeck.slides[index];
  const live = !!run && isRunLive(run.status);
  const disabled = checkingRun || busy || assetBusy || live || !!project.proposal;
  const issues = sceneFor(activeDeck, index).issues;
  const chatMessages = [...(project.chat?.messages ?? []), ...(pendingUser && !(project.chat?.messages ?? []).some((item) => item.id === pendingUser.id) ? [pendingUser] : [])];
  const waitingQuestion = run?.status === "waiting_user" ? run.pendingQuestion : null;
  // A project that never received an AI deck only holds a placeholder cover: the editor shows an empty state instead.
  const fresh = project.revision === 1 && !project.history.length;
  const noSlides = fresh && !(showProposal && project.proposal);
  const template = currentTemplate(activeDeck);
  const figures = documentFigures({ source: project.source, materials: project.materials });
  // Template yang dipilih di chat sebelum deck pertama ("Tampilan: Korporat Navy").
  const chosenTemplate = [...chatMessages].reverse().find((item) => item.role === "user" && /^Tampilan: /.test(item.content))?.content.slice("Tampilan: ".length).trim();
  const chatBlocked = project.proposal ? "Pilih Gunakan hasil ini atau Abaikan pada hasil AI di atas sebelum mengirim pesan baru."
    : dirty ? "Simpan perubahan di editor slide sebelum melanjutkan chat."
    : checkingRun || assetBusy ? "Tunggu proses yang sedang berjalan selesai." : "";

  function adopt(next: Project) {
    setProject(next); resetDeck(next.deck); setShowProposal(!!next.proposal);
    setSelected((value) => Math.min(value, next.deck.slides.length - 1));
  }
  function undo() {
    if (disabled) return;
    const previous = undoDeck();
    if (previous) setSelected((value) => Math.min(value, previous.slides.length - 1));
  }
  /** Hapus teks, kartu, label, atau gambar yang dipilih. Judul wajib ada, jadi hanya bisa diubah. */
  function removeSelected(object: EditTarget) {
    if (disabled) return;
    if (!canRemove(object)) { setNotice("Judul wajib ada di setiap slide. Ubah teksnya, atau hapus slidenya."); return; }
    const next = removeObject(slide, object);
    if (next === slide) return;
    setDeck({ ...deck, slides: deck.slides.map((item) => item.id === slide.id ? next : item) });
    setTarget(null); setNotice(`${TARGET_LABELS[object]} dihapus. Tekan Urungkan atau Ctrl+Z untuk mengembalikannya.`);
  }
  function editSlide(patch: Partial<PresentationSlide>, field = "") {
    if (disabled) return;
    const id = slide.id;
    setDeck((current) => ({ ...current, slides: current.slides.map((item) => item.id === id ? mergeSlide(item, patch) : item) }), field && `${id}:${field}`);
  }
  async function follow(first: () => Promise<Response>, knownId = "") {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice(""); setEvents([]);
    setStartedAt(Date.now()); setLastBeatAt(Date.now());
    const controller = new AbortController(); abort.current = controller;
    let runId = knownId;
    try {
      const result = await followRun({ first, continueUrl: `${root}/run`, runId: () => runId, signal: controller.signal, observer: {
        onRun: (value) => { runId = value.id; setRun(value); setLastBeatAt(Date.now()); },
        onEvent: (event) => { setEvents((items) => [...items.slice(-9), event]); setLastBeatAt(Date.now()); },
        onHeartbeat: () => setLastBeatAt(Date.now()),
      } });
      if (controller.signal.aborted) return;
      const next = (await api<{ project: Project }>(root, undefined, "GET", controller.signal)).project;
      setPendingUser(null);
      adopt(next);
      if (result?.error) setError(result.error);
      // A pending proposal already has its own review bar; no second notice for the same thing.
    } catch (e) { if (!controller.signal.aborted) setError(getErrorMessage(e)); }
    finally { if (!controller.signal.aborted) { busyRef.current = false; setBusy(false); } }
  }
  /** Kirim satu giliran chat; AI memegang konteks penuh dan membaca bahan lewat tool, bukan lewat teks yang disalin klien. */
  function sendChat(message: string) {
    if (chatBlocked || busyRef.current || live) return;
    setPendingUser({ id: `pending-${Date.now()}`, role: "user", content: message, at: new Date().toISOString() });
    void follow(() => authenticatedFetch(`${root}/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseRevision: project.revision, message }) }));
  }
  async function cancelRun() {
    if (!run) return;
    try { setRun((await api<{ run: AgentRunPublic }>(`${root}/run`, { runId: run.id, action: "cancel" })).run); }
    catch (e) { setError(getErrorMessage(e)); }
  }
  async function reloadProject() {
    const next = (await api<{ project: Project }>(root)).project;
    // Perubahan yang belum disimpan tidak hilang karena pengguna mengubah bahan atau pilihan gambar AI.
    if (dirty && next.revision === project.revision && !next.proposal) setProject(next); else adopt(next);
  }
  /** Pasang gambar hasil AI ke slide. Bila tidak ada perubahan lain, langsung disimpan. */
  function applyArt(items: ArtPlacement[]) {
    if (disabled || !items.length) return;
    const next = { ...deck, slides: deck.slides.map((item) => {
      const hit = items.find((entry) => entry.slideId === item.id);
      return hit ? { ...item, art: { fileId: hit.fileId, role: hit.role, alt: hit.alt }, adjustments: (item.adjustments || []).filter((entry) => entry.target !== "art") } : item;
    }) };
    if (dirty) { setDeck(next); setNotice("Gambar dipasang. Simpan perubahan untuk menyimpannya."); return; }
    void action(async () => {
      adopt((await api<{ project: Project }>(root, { baseRevision: project.revision, deck: next }, "PATCH")).project);
      setNotice(items.length > 1 ? `${items.length} gambar dipasang dan disimpan.` : "Gambar dipasang dan disimpan.");
    });
  }

  // Gambar AI usulan rencana dipasang server ke slide kosong saat selesai (poin G). Editor memantau job-nya di
  // semua tampilan (Chat AI maupun Edit slide): tanpa perubahan lokal → muat ulang hasil server; ada perubahan
  // belum disimpan → pasang di editor juga agar tidak tertimpa saat disimpan.
  const dirtyRef = useRef(dirty);
  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
  const [handledArt, setHandledArt] = useState<string[]>([]);
  /** Kegagalan hanya diberitahukan untuk gambar yang prosesnya terlihat berjalan di sesi ini, bukan kegagalan lama. */
  const watchedArt = useRef(false);
  const artTries = useRef<Record<string, number>>({});
  // Dibandingkan dengan deck di server: gambar yang dihapus pengguna di editor tidak boleh dipasang lagi.
  const pendingArt = (project.plan?.images ?? []).filter((image) => image.jobId && image.slideId && !handledArt.includes(image.jobId) && !project.deck.slides.find((item) => item.id === image.slideId)?.art);
  const pendingArtKey = pendingArt.map((image) => image.jobId).join("|");
  useEffect(() => {
    if (!pendingArtKey) return;
    let stopped = false;
    const check = async () => {
      let jobs: ArtJob[];
      try { jobs = (await api<{ jobs: ArtJob[] }>(`${root}/art`)).jobs; } catch { return; }
      if (stopped) return;
      if (jobs.some((job) => (job.status === "queued" || job.status === "running") && pendingArt.some((image) => image.jobId === job.id))) watchedArt.current = true;
      const ended = pendingArt.flatMap((image) => {
        const job = jobs.find((item) => item.id === image.jobId);
        return job && (job.status === "done" || job.status === "failed") ? [{ image, job }] : [];
      });
      if (!ended.length) return;
      if (!dirtyRef.current && busyRef.current) return; // tunggu proses AI selesai, lalu muat ulang
      // Status diambil dari slide di server, bukan dari job: job yang selesai belum tentu terpasang.
      let latest: Project;
      try { latest = (await api<{ project: Project }>(root)).project; } catch { return; } // dicoba lagi pada pemeriksaan berikutnya
      if (stopped) return;
      const onSlide = ({ image, job }: (typeof ended)[number]) => job.status === "done" && !!job.fileId && latest.deck.slides.find((item) => item.id === image.slideId)?.art?.fileId === job.fileId;
      // Server memasang gambar sesaat setelah job selesai; beri dua kesempatan sebelum dianggap tidak dipasang.
      const finished = ended.filter((item) => {
        if (item.job.status === "failed" || onSlide(item)) return true;
        const tries = (artTries.current[item.job.id] ?? 0) + 1;
        artTries.current[item.job.id] = tries;
        return tries > 2;
      });
      if (!finished.length) return;
      setHandledArt((current) => [...current, ...finished.map(({ image }) => image.jobId!)]);
      const placed = finished.filter(onSlide);
      const failed = finished.filter(({ job }) => job.status === "failed").length;
      const failure = failed && watchedArt.current ? `${failed} gambar AI gagal dibuat. Lihat panel Rencana untuk penyebabnya.` : "";
      if (!placed.length) { if (failure) setNotice(failure); return; }
      const count = placed.length > 1 ? `${placed.length} gambar AI` : "Gambar AI";
      if (dirtyRef.current) {
        setDeck((current) => ({ ...current, slides: current.slides.map((item) => {
          const hit = placed.find(({ image }) => image.slideId === item.id);
          return hit && !item.art && !item.locked ? { ...item, art: { fileId: hit.job.fileId!, role: hit.image.role, alt: hit.image.prompt.slice(0, 300) }, adjustments: (item.adjustments || []).filter((entry) => entry.target !== "art") } : item;
        }) }));
        setNotice(`${count} selesai dan dipasang. Simpan perubahan untuk menyimpannya. ${failure}`.trim());
      } else { adopt(latest); setNotice(`${count} selesai dan dipasang. ${failure}`.trim()); }
    };
    void check();
    const timer = window.setInterval(() => void check(), 6000);
    return () => { stopped = true; window.clearInterval(timer); };
    // pendingArt diturunkan dari pendingArtKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingArtKey, root]);
  useEffect(() => {
    let disposed = false;
    fetchActiveRun(`${root}/run`).then((active) => {
      if (disposed) return;
      if (active) {
        setRun(active);
        if (isRunLive(active.status)) void follow(() => authenticatedFetch(`${root}/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: active.id, action: "continue" }) }), active.id);
      }
    }).catch((e) => { if (!disposed) setError(getErrorMessage(e)); }).finally(() => { if (!disposed) setCheckingRun(false); });
    return () => { disposed = true; abort.current?.abort(); };
    // The editor is remounted for each project; nothing is generated until the user sends a chat message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function action(work: () => Promise<void>) {
    if (busyRef.current || checkingRun || assetBusy) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (e) { setError(getErrorMessage(e)); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function save() {
    const cleaned = { ...deck, slides: deck.slides.map(withoutEmptyBody) };
    const untitled = cleaned.slides.findIndex((item) => !item.title.trim());
    if (untitled >= 0) throw new Error(`Slide ${untitled + 1} belum punya judul. Isi judulnya, lalu simpan lagi.`);
    if (!cleaned.title.trim()) throw new Error("Nama presentasi belum diisi.");
    const parsed = deckSchema.safeParse(cleaned);
    if (!parsed.success) throw new Error("Periksa teks dan posisi objek. Ada teks yang terlalu panjang atau objek di luar batas slide.");
    const next = (await api<{ project: Project }>(root, { baseRevision: project.revision, deck: parsed.data }, "PATCH")).project;
    adopt(next); setNotice("Perubahan tersimpan."); return next;
  }
  async function download() {
    const saved = dirty ? await save() : project;
    const response = await authenticatedFetch(`${root}/export`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseRevision: saved.revision }) });
    if (!response.ok) { const result = await response.json().catch(() => null); throw new Error(result?.error || "Ekspor gagal."); }
    const url = URL.createObjectURL(await response.blob()); const link = document.createElement("a"); link.href = url;
    link.download = `${saved.deck.title.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 80) || "presentasi"}.pptx`; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    const added = splitForExport(saved.deck).length - saved.deck.slides.length;
    setNotice(`${added ? `PPTX diunduh. Isi yang tidak muat dengan huruf 14 pt dipindahkan ke ${added} slide tambahan di file.` : "PPTX diunduh."} Jalankan Slide Show untuk memeriksa animasi dan hasil akhir.`);
  }
  async function uploadImage(file: File) {
    if (disabled) return;
    if (slide.art && !window.confirm("Slide ini sudah punya gambar. Ganti dengan gambar baru?")) return;
    const id = slide.id;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 4 * 1024 * 1024) { setError("Gunakan PNG/JPEG maksimal 4 MB."); return; }
    await action(async () => {
      const form = new FormData(); form.append("file", file);
      const response = await authenticatedFetch("/api/files/upload", { method: "POST", body: form });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) throw new Error(data?.error || "Gambar gagal diunggah.");
      setDeck((current) => ({ ...current, slides: current.slides.map((item) => item.id === id ? { ...item, art: { fileId: data.data.fileId, role: "hero", alt: file.name.slice(0, 300) }, adjustments: (item.adjustments || []).filter((entry) => entry.target !== "art") } : item) }));
      setTarget("art"); setNotice("Gambar ditambahkan. Geser dan tarik sudut untuk mengatur ukurannya, lalu simpan.");
    });
  }
  function reorder(offset: number) {
    if (disabled) return;
    const next = index + offset; if (next < 0 || next >= deck.slides.length) return;
    const slides = [...deck.slides]; [slides[index], slides[next]] = [slides[next], slides[index]];
    setDeck({ ...deck, slides }); setSelected(next);
  }
  function add(duplicate = false) {
    if (disabled || deck.slides.length >= 20) return;
    const item: PresentationSlide = duplicate ? { ...slide, id: crypto.randomUUID(), locked: false } : { id: crypto.randomUUID(), title: "Pesan utama slide", eyebrow: "", body: ["Tambahkan penjelasan singkat."], notes: "", source: "", layout: "split", locked: false, visual: { motif: "none", background: "solid" } };
    const slides = [...deck.slides]; slides.splice(index + 1, 0, item); setDeck({ ...deck, slides }); setSelected(index + 1);
  }
  function revise() {
    if (disabled || dirty || !instruction.trim()) return;
    void follow(() => authenticatedFetch(`${root}/revise`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ baseRevision: project.revision, slideId: slide.id, instruction, preserve }) }));
  }
  function resume() {
    if (!run || dirty) return;
    void follow(() => authenticatedFetch(`${root}/run`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: run.id, action: "resume" }) }), run.id);
  }
  function setDeckAnimation(animation: AnimationPreset) {
    if (disabled) return;
    // Preset berlaku untuk seluruh deck; bersihkan motion per-slide agar preset deck yang menentukan.
    setDeck({ ...deck, animation, slides: deck.slides.map((item) => item.visual ? { ...item, visual: { motif: item.visual.motif, background: item.visual.background } } : item) });
  }
  /** Ganti template seluruh deck tanpa AI. Tanpa perubahan lain langsung disimpan (versi lama ada di tab Versi). */
  function changeTemplate(next: KitTemplate) {
    if (disabled) return;
    if (deck.slides.some((item) => item.locked) && !window.confirm("Ada slide yang dikunci dari revisi AI. Template baru juga berlaku untuk slide itu. Lanjutkan?")) return;
    const changed = applyTemplate(deck, next);
    setGallery(null);
    if (dirty) { setDeck(changed); setNotice(`Template diganti ke ${next.label}. Simpan perubahan untuk menyimpannya.`); return; }
    void action(async () => {
      adopt((await api<{ project: Project }>(root, { baseRevision: project.revision, deck: changed }, "PATCH")).project);
      setNotice(`Template diganti ke ${next.label} dan disimpan. Versi sebelumnya bisa dipulihkan dari tab Versi.`);
    });
  }
  /** Pasang gambar dari dokumen: di slide ini bila komposisinya menampilkan gambar, selain itu sebagai slide baru. */
  function placeFigure(figure: DocumentFigure) {
    if (disabled) return;
    const caption = figureDisplayCaption(figure.title);
    const art = { fileId: figure.fileId, role: "cutout" as const, alt: caption.slice(0, 300) };
    setPickingFigure(false);
    if (SHOWS_ART.has(slide.layout)) {
      if (slide.art && !window.confirm("Slide ini sudah punya gambar. Ganti dengan gambar dari bahan?")) return;
      editSlide({ art, adjustments: (slide.adjustments || []).filter((entry) => entry.target !== "art") });
      setTarget("art"); setNotice("Gambar dipasang utuh. Geser atau ubah ukurannya bila perlu, lalu simpan.");
      return;
    }
    if (deck.slides.length >= 20) { setError("Presentasi sudah 20 slide. Hapus satu slide atau pasang gambar di slide berkomposisi Gambar atau diagram."); return; }
    const item: PresentationSlide = { id: crypto.randomUUID(), title: figureSlideTitle(figure.title), eyebrow: "", body: [caption], notes: "", source: "", layout: "figure", locked: false, art };
    const slides = [...deck.slides]; slides.splice(index + 1, 0, item);
    setDeck({ ...deck, slides }); setSelected(index + 1); setTarget("art");
    setNotice("Gambar ditambahkan sebagai slide baru setelah slide ini. Simpan perubahan untuk menyimpannya.");
  }
  // Ctrl+Z di luar kotak teks; di dalam kotak teks browser mengurus urungkan sendiri.
  useEffect(() => {
    if (view !== "edit") return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== "z") return;
      if ((event.target as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable=true]")) return;
      event.preventDefault(); undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const targetText = target === "title" ? slide.title : target === "eyebrow" ? slide.eyebrow : target?.startsWith("body-") ? slide.body[Number(target.slice(5))] ?? "" : "";
  const closePlayer = () => setPlaying(false);
  return <main className={`${styles.editor} ${view === "chat" ? styles.chatMode : ""}`}>
    <GuidedTour id="presentasi-editor" steps={PRESENTASI_TOUR.slice(2)} />
    <header className={styles.toolbar}><button className={styles.back} disabled={busy || live || assetBusy} onClick={() => { if (!dirty || window.confirm("Perubahan belum disimpan. Tinggalkan editor?")) onClose(); }}>Semua presentasi</button><div className={styles.documentTitle}><strong>{deck.title}</strong><span>{dirty ? "Ada perubahan belum disimpan" : "Tersimpan"}</span></div><div data-tour="ppt-mode" className={styles.viewSwitch} role="group" aria-label="Mode kerja"><button aria-pressed={view === "chat"} onClick={() => setView("chat")}><MessagesSquare size={16} /> Chat AI</button><button aria-pressed={view === "edit"} onClick={() => setView("edit")}><PencilLine size={16} /> Edit slide</button></div><div data-tour="ppt-unduh" className={styles.toolbarActions}><button disabled={noSlides} onClick={() => setPlaying(true)}><Play size={16} /> <span className={styles.actionLabel}>Tayangkan</span></button><button disabled={disabled || fresh} onClick={() => setGallery({ mode: "change" })} title="Ganti template tanpa memakai kuota AI"><Palette size={16} /> <span className={styles.actionLabel}>Template</span></button><button disabled={disabled || !dirty} onClick={() => void action(async () => { await save(); })}><Save size={16} /> <span className={styles.actionLabel}>Simpan</span></button><button className={styles.primary} disabled={busy || live || assetBusy || !!project.proposal || fresh} title={fresh ? "Unduh tersedia setelah AI menyusun slide." : undefined} onClick={() => void action(download)}><Download size={16} /> <span className={styles.actionLabel}>Unduh PPTX</span></button></div></header>
    {error && <div role="alert" className={styles.error}><span>{error}</span>{run?.status === "failed" && !live
      // Run AI gagal: kirim giliran chat baru yang melanjutkan permintaan terakhir (riwayat chat tetap dibaca AI).
      ? <button disabled={!!chatBlocked || busy} title={chatBlocked || undefined} onClick={() => { setError(""); sendChat(RETRY_MESSAGE); }}>Coba lagi</button>
      : <button onClick={() => void action(async () => { if (!dirty || window.confirm("Muat ulang akan mengganti perubahan yang belum disimpan.")) adopt((await api<{ project: Project }>(root)).project); })}>Muat ulang</button>}<button onClick={() => setError("")} aria-label="Tutup pesan"><X size={16} /></button></div>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}
    {((view === "edit" && (busy || live)) || run?.status === "paused") && <div className={styles.runStatus} role="status"><Loader2 size={16} className={busy || live ? "animate-spin" : ""} /><span>{run ? describeRunStatus(run) : "Menyiapkan slide Anda..."} {events.at(-1)?.text}</span>{run && (live || run.status === "paused") && <button onClick={() => void cancelRun()}>Batalkan</button>}{run?.status === "paused" && <button disabled={busy || dirty} onClick={resume}>Lanjutkan</button>}</div>}
    {project.proposal && <div className={styles.proposal}><div><strong>Hasil AI siap ditinjau.</strong> <span className={styles.proposalHint}>{view === "chat" ? "Pratinjau ada di panel kanan." : "Pilih slide di kiri untuk melihatnya."} {AI_IMAGE_NOTE[project.aiImages ?? "ask"]}</span></div><button onClick={() => setShowProposal(!showProposal)}>{showProposal ? "Bandingkan versi sebelumnya" : "Lihat hasil AI"}</button><button disabled={busy || dirty || !showProposal} onClick={() => void action(async () => { const next = (await api<{ project: Project }>(`${root}/proposal`, { baseRevision: project.revision, runId: project.proposal!.runId, action: "accept" })).project; adopt(next); setNotice(acceptNotice(next)); })}><Check size={16} /> Gunakan hasil ini</button><button disabled={busy} onClick={() => void action(async () => { adopt((await api<{ project: Project }>(`${root}/proposal`, { baseRevision: project.revision, runId: project.proposal!.runId, action: "discard" })).project); })}>Abaikan</button></div>}
    {view === "chat" ? <div className={styles.chatView}>
      <section data-tour="ppt-chat" className={styles.chatColumn} aria-label="Chat dengan AI presentasi"><PresentationChat root={root} figures={figures} messages={chatMessages} sourceTitle={project.source?.title} question={waitingQuestion} run={run} events={events} startedAt={startedAt} lastBeatAt={lastBeatAt} working={busy || live} blockedReason={chatBlocked} onSend={sendChat} onCancel={() => void cancelRun()} onProject={reloadProject} onError={setError} /></section>
      <aside data-tour="ppt-rencana" className={styles.chatAside} aria-label="Pratinjau slide dan rencana"><PresentationPlanPanel root={root} revision={project.revision} deck={deck} shownDeck={activeDeck} showingProposal={showProposal && !!project.proposal} fresh={fresh} plan={project.plan} aiImages={project.aiImages} materials={project.materials ?? []} source={project.source} working={busy || live} canPickTemplate={!chatBlocked && !busy && !live} canChangeTemplate={!disabled && !fresh} canStartImages={!fresh && !dirty && !disabled} chosenTemplate={chosenTemplate} currentTemplate={fresh ? undefined : template?.label} figures={figures} onOpenSlide={(i) => { setSelected(i); setTarget("title"); setPanel("edit"); setView("edit"); }} onOpenGallery={(initial) => setGallery({ mode: fresh ? "start" : "change", initial })} onApplyArt={applyArt} onProject={reloadProject} onError={setError} /></aside>
    </div> : noSlides ? <div className={styles.emptyEditor}>
      <Presentation size={36} aria-hidden="true" />
      <h2>Belum ada slide</h2>
      <p>Slide muncul di sini setelah AI menyusunnya. Ceritakan topik Anda dan lampirkan bahan di Chat AI, atau pilih template dulu di panel kanan Chat AI.</p>
      <button className={styles.primary} onClick={() => setView("chat")}><MessagesSquare size={16} /> Buka Chat AI</button>
    </div> : <div className={styles.workspace}>
      <aside className={styles.filmstrip} aria-label="Daftar slide"><div className={styles.railHeading}><strong>Slide Anda</strong><span>{activeDeck.slides.length}</span></div><ol>{activeDeck.slides.map((item, i) => <li key={item.id}><button aria-current={index === i ? "true" : undefined} className={index === i ? styles.activeSlide : ""} onClick={() => { setSelected(i); setTarget("title"); }}><Preview deck={activeDeck} index={i} /><span><b>{String(i + 1).padStart(2, "0")}</b> {item.title}</span></button></li>)}</ol><button disabled={disabled || deck.slides.length >= 20} onClick={() => add()}><Plus size={15} /> Tambah slide</button></aside>
      <section className={styles.stage}><div className={styles.stageHeading}><span>SLIDE {index + 1} / {activeDeck.slides.length}</span><span>Klik objek, geser, atau tarik sudutnya</span></div><SlideCanvas key={slide.id} deck={activeDeck} index={index} disabled={disabled} selected={target} onSelect={(value) => { setTarget(value); setPanel("edit"); }} onChange={(value) => editSlide(value)} onRemove={removeSelected} /><div className={styles.quickTools}><button disabled={disabled || !canUndo} onClick={undo} title="Urungkan perubahan terakhir (Ctrl+Z)"><Undo2 size={16} /> Urungkan</button><button disabled={disabled} onClick={() => fileInput.current?.click()}><ImagePlus size={16} /> Tambah gambar</button><input ref={fileInput} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void uploadImage(file); }} />{figures.length > 0 && <button disabled={disabled} aria-expanded={pickingFigure} onClick={() => setPickingFigure((value) => !value)}><FileImage size={16} /> Gambar dari bahan</button>}<button disabled={disabled || index === 0} onClick={() => reorder(-1)} aria-label="Geser slide ke atas"><ArrowUp size={16} /></button><button disabled={disabled || index === deck.slides.length - 1} onClick={() => reorder(1)} aria-label="Geser slide ke bawah"><ArrowDown size={16} /></button><button disabled={disabled || deck.slides.length >= 20} onClick={() => add(true)}><Copy size={16} /> Duplikat</button><button disabled={disabled || deck.slides.length === 1} onClick={() => { if (window.confirm("Hapus slide ini?")) { setDeck({ ...deck, slides: deck.slides.filter((_, i) => i !== index) }); setSelected(Math.max(0, index - 1)); } }} aria-label="Hapus slide"><Trash2 size={16} /></button></div>{pickingFigure && figures.length > 0 && <div className={styles.figurePicker} role="group" aria-label="Pilih gambar dari bahan"><p>{SHOWS_ART.has(slide.layout) ? "Gambar dipasang utuh di slide ini." : "Komposisi slide ini tidak menampilkan gambar, jadi gambar ditambahkan sebagai slide baru setelahnya."}</p><div className={styles.figureGrid}>{figures.slice(0, figureLimit).map((figure) => <button key={figure.fileId} type="button" disabled={disabled} onClick={() => placeFigure(figure)}><span className={styles.figureThumb} style={{ backgroundImage: `url("${imageHref(figure.fileId)}")` }} aria-hidden="true" /><span>{figureDisplayCaption(figure.title)}</span></button>)}</div>{figures.length > figureLimit && <button type="button" onClick={() => setFigureLimit(figureLimit + FIGURES_PER_PAGE)}>{`Tampilkan ${Math.min(FIGURES_PER_PAGE, figures.length - figureLimit)} gambar lagi`}</button>}</div>}<p className={styles.previewNote}>Teks dan posisi objek ikut ke PPTX. Font dan animasi dapat berbeda di PowerPoint.</p>{issues.length > 0 && <details className={styles.quality}><summary>Periksa kualitas slide ({issues.length})</summary>{issues.map((issue) => <p key={issue.code}>{issue.message}</p>)}</details>}</section>
      <aside className={styles.inspector}><div className={styles.tabs} role="tablist" aria-label="Edit presentasi">{([['edit', 'Edit'], ['design', 'Tampilan'], ['history', 'Versi']] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={panel === id} onClick={() => setPanel(id)}>{label}</button>)}</div>
        {panel === "edit" && <div className={styles.panel}><h3>{target ? TARGET_LABELS[target] : "Pilih objek di slide"}</h3><fieldset disabled={disabled}>{target && target !== "art" && <label>Ubah teks<textarea rows={5} maxLength={target === "title" ? 120 : target === "eyebrow" ? 60 : 220} value={targetText} onChange={(e) => { if (target === "title") editSlide({ title: e.target.value }, "title"); else if (target === "eyebrow") editSlide({ eyebrow: e.target.value }, "eyebrow"); else { const body = [...slide.body]; body[Number(target.slice(5))] = e.target.value; editSlide({ body }, target); } }} /></label>}{canRemove(target) && target !== "art" && <button onClick={() => removeSelected(target)}><Trash2 size={14} /> {`Hapus ${TARGET_LABELS[target].toLowerCase()}`}</button>}{target === "art" && <><p className={styles.help}>Geser gambar di kanvas atau tarik titik sudut untuk mengatur ukuran.</p><button onClick={() => removeSelected("art")}><Trash2 size={14} /> Hapus gambar</button></>}{target && slide.adjustments?.some((item) => item.target === target) && <button onClick={() => editSlide({ adjustments: (slide.adjustments || []).filter((item) => item.target !== target) })}>Kembalikan posisi awal</button>}<small>Tip: pilih objek, lalu gunakan tombol panah untuk menggeser sedikit. Shift + panah untuk langkah lebih besar, Delete untuk menghapus objek.</small><label>Catatan pembicara<textarea rows={4} maxLength={2000} value={slide.notes} onChange={(e) => editSlide({ notes: e.target.value }, "notes")} /></label></fieldset><div className={styles.aiSection}><h3><Sparkles size={15} /> Minta AI memperbaiki slide</h3><label>Yang ingin diubah<textarea rows={3} maxLength={4000} disabled={busy || live} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Misalnya: ringkas penjelasannya, tapi jangan ubah angka" /></label><label>Pertahankan<select value={preserve} onChange={(e) => setPreserve(e.target.value as typeof preserve)}><option value="content">Isi dan sumber</option><option value="design">Tampilan dan posisi</option><option value="none">Boleh ubah keduanya</option></select></label><button disabled={disabled || dirty || slide.locked || !instruction.trim()} onClick={revise}><Sparkles size={15} /> Buat usulan</button>{dirty && <small>Simpan perubahan sebelum meminta revisi AI.</small>}</div><details className={styles.advanced}><summary>Isi dan pengaturan tambahan</summary><fieldset disabled={disabled}><label>Nama presentasi<input maxLength={120} value={deck.title} onChange={(e) => setDeck({ ...deck, title: e.target.value }, "deck-title")} /></label><label>Komposisi<select value={deck.design ? LEGACY_TO_KIT[slide.layout] ?? slide.layout : slide.layout} onChange={(e) => editSlide({ layout: e.target.value as PresentationSlide["layout"], adjustments: [] })}>{(deck.design ? KIT_LAYOUTS : LAYOUT_IDS).map((id) => <option key={id} value={id}>{LAYOUT_LABELS[id]}</option>)}</select></label><label>Sumber ringkas<textarea rows={2} maxLength={350} value={slide.source} onChange={(e) => editSlide({ source: e.target.value }, "source")} /></label>{slide.body.map((text, i) => <Fragment key={i}><label>Teks {i + 1}<textarea maxLength={220} value={text} onChange={(e) => editSlide({ body: slide.body.map((value, j) => i === j ? e.target.value : value) }, `body-${i}`)} /></label><button onClick={() => removeSelected(`body-${i}` as EditTarget)}><Trash2 size={14} /> {`Hapus isi ${i + 1}`}</button></Fragment>)}<button disabled={slide.body.length >= 4} onClick={() => editSlide({ body: [...slide.body, "Teks baru"] })}><Plus size={14} /> Tambah teks</button><button aria-pressed={slide.locked} onClick={() => editSlide({ locked: !slide.locked })}>{slide.locked ? "Buka kunci AI" : "Kunci dari revisi AI"}</button></fieldset></details></div>}
        {panel === "design" && <><div className={styles.panel}><h3>Template</h3><div className={styles.templateCurrent}><Preview deck={activeDeck} index={0} /><div><strong>{template?.label ?? "Tampilan lama"}</strong><small>{template ? template.description : "Presentasi ini dibuat sebelum template baru tersedia. Pilih template agar tampilan dan komposisinya lengkap."}</small></div></div><button disabled={disabled} onClick={() => setGallery({ mode: "change" })}><Palette size={15} /> Ganti template</button>{deck.design && <label>Huruf<select disabled={disabled} value={deck.design.fonts} onChange={(e) => setDeck({ ...deck, design: { ...deck.design!, fonts: e.target.value as FontPairId } })}>{[...((CATALOG_PAIR_IDS as string[]).includes(deck.design.fonts) ? [] : [deck.design.fonts]), ...CATALOG_PAIR_IDS].map((id) => <option key={id} value={id}>{FONT_PAIRS[id].label}</option>)}</select></label>}{deck.design && <button disabled={disabled} onClick={() => setDeck({ ...deck, design: shuffleDecor(deck.design!) })}><Sparkles size={15} /> Acak ulang dekorasi</button>}<label>Animasi<select disabled={disabled} value={new Set(deck.slides.map((item) => slideAnimation(deck, item))).size > 1 ? "mixed" : slideAnimation(deck, deck.slides[0])} onChange={(e) => setDeckAnimation(e.target.value as AnimationPreset)}><option value="mixed" disabled>Berbeda per slide</option><option value="none">Tanpa animasi</option><option value="halus">Halus</option><option value="dinamis">Dinamis</option><option value="ceria">Ceria</option><option value="ketik">Ketik</option></select></label><button onClick={() => setPlaying(true)}><Play size={16} /> Lihat saat pindah slide</button><small>Pilihan animasi juga diekspor ke PPTX. Pengaturan tanpa animasi tidak dipaksa menjadi animasi oleh AI.</small></div><details className={styles.advanced}><summary>{deck.design ? "Gambar AI dan animasi per slide" : "Elemen, background & gambar AI"}</summary><VisualControls key={slide.id} root={root} revision={project.revision} deck={activeDeck} slide={slide} disabled={disabled} saved={!dirty} onDeckChange={setDeck} onSlideChange={editSlide} onBusyChange={setAssetBusy} /></details></>}
        {panel === "history" && <div className={styles.panel}><h3>Versi sebelumnya</h3><p className={styles.help}>Lima versi terakhir bisa dipulihkan tanpa menimpa versi saat ini.</p>{project.history.map((item) => <div className={styles.historyItem} key={item.revision}><strong>Versi {item.revision}: {item.title}</strong><small>{new Date(item.createdAt).toLocaleString("id-ID")}</small><button disabled={disabled || dirty} onClick={() => void action(async () => { if (window.confirm(`Pulihkan versi ${item.revision}?`)) adopt((await api<{ project: Project }>(`${root}/restore`, { baseRevision: project.revision, revision: item.revision })).project); })}>Pulihkan</button></div>)}<button className={styles.danger} disabled={busy || live || assetBusy} onClick={() => void action(async () => { if (window.confirm("Hapus presentasi dan riwayatnya?")) { await api(root, {}, "DELETE"); onClose(); } })}><Trash2 size={15} /> Hapus presentasi</button></div>}
      </aside>
    </div>}
    {playing && <SlidePlayer deck={activeDeck} initialIndex={index} onClose={closePlayer} />}
    {gallery && <TemplateGallery
      initial={gallery.initial ?? (gallery.mode === "start" ? chosenTemplate : undefined)}
      deck={gallery.mode === "change" ? deck : undefined}
      currentId={gallery.mode === "change" ? currentTemplate(deck)?.id : undefined}
      actionLabel={gallery.mode === "start" ? "Pakai template ini" : "Terapkan ke presentasi"}
      disabled={gallery.mode === "start" ? !!chatBlocked || busy || live : disabled}
      onPick={(next) => { if (gallery.mode === "start") { setGallery(null); sendChat(`Tampilan: ${next.label}`); } else changeTemplate(next); }}
      onClose={() => setGallery(null)}
    />}
  </main>;
}
