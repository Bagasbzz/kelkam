"use client";

/**
 * Panel chat AI Diagram (U2): percakapan bolak-balik, lampiran bahan, kartu rencana, dan progres per diagram.
 * Diagram ditulis AI di server; panel ini hanya memberi tahu halaman agar memuat ulang proyek.
 */
import { useEffect, useRef, useState } from "react";
import { Bot, CheckCircle2, Circle, FileText, ListChecks, Loader2, Paperclip, Send, X } from "lucide-react";
import AgentRunProgress from "@/components/ui/AgentRunProgress";
import SimpleMarkdown from "@/components/ui/SimpleMarkdown";
import { controlRun, fetchActiveRun, followRun, type AgentEvent, type AgentRunPublic } from "@/lib/client/agent-run";
import { authenticatedFetch } from "@/components/AuthProvider";
import { addDiagramMaterial, diagramRoot, removeDiagramMaterial, type DiagramProject } from "@/lib/client/diagram-api";
import { attachmentError, LONG_TEXT_CHARS, MAX_CHAT_ATTACHMENTS, splitLongMessage, textAttachment } from "@/lib/client/report-attachments";
import { getErrorMessage } from "@/lib/errors";

const ACCEPT = ".pdf,.docx,.pptx,.zip,.txt,.md,.csv,.json,.sql,.js,.jsx,.ts,.tsx,.py,.java,.php,.kt,.dart,.go,.cs,.c,.cpp,.html,.xml,.yml,.yaml,.png,.jpg,.jpeg,.webp";
const STARTERS = [
  "Buat activity diagram proses login",
  "Buat use case diagram sistem perpustakaan",
  "Saya lampirkan kode proyek, buatkan diagram yang diperlukan untuk laporan",
];

interface Props {
  project: DiagramProject;
  activeDiagramId: string | null;
  initialPrompt?: string;
  onProject: (project?: DiagramProject) => Promise<void> | void;
  onOpenDiagram: (diagramId: string) => void;
  onClose: () => void;
}

export default function DiagramChatPanel({ project, activeDiagramId, initialPrompt, onProject, onOpenDiagram, onClose }: Props) {
  const root = diagramRoot(project.id);
  const [input, setInput] = useState(initialPrompt ?? "");
  const [pending, setPending] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<AgentRunPublic | null>(null);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [working, setWorking] = useState(false);
  const [startedAt, setStartedAt] = useState(0);
  const [lastBeatAt, setLastBeatAt] = useState(0);
  const [localUser, setLocalUser] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const onProjectRef = useRef(onProject);
  useEffect(() => { onProjectRef.current = onProject; }, [onProject]);

  const busy = working || uploading;
  const messages = project.chat;
  const last = messages[messages.length - 1];
  const options = !busy && last?.role === "assistant" ? last.options ?? [] : [];
  const doneKeys = new Set(project.diagrams.map((d) => d.planKey).filter(Boolean));

  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [messages.length, events.length, localUser, working]);

  async function follow(first: () => Promise<Response>, initial?: AgentRunPublic) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    let runId = initial?.id ?? "";
    setWorking(true); setError(null);
    setRun(initial ?? null); setEvents(initial?.events ?? []);
    setStartedAt(initial ? new Date(initial.createdAt).getTime() : Date.now()); setLastBeatAt(Date.now());
    try {
      const final = await followRun({
        first, continueUrl: `${root}/run`, runId: () => runId, signal: controller.signal,
        observer: {
          onRun: (r) => { runId = r.id; setRun(r); setEvents(r.events); setLastBeatAt(Date.now()); },
          onEvent: (ev) => {
            setEvents((prev) => [...prev.slice(-80), ev]); setLastBeatAt(Date.now());
            // Progres per diagram: tab baru langsung muncul saat AI selesai menulis satu diagram.
            if (/^(Diagram "|Rencana )/.test(ev.text)) void onProjectRef.current();
          },
          onHeartbeat: () => setLastBeatAt(Date.now()),
        },
      });
      if (controller.signal.aborted) return;
      if (final?.status === "failed") setError(final.error || "AI gagal menyelesaikan permintaan.");
    } catch (e) {
      if (!controller.signal.aborted) setError(getErrorMessage(e));
    } finally {
      if (abortRef.current === controller) {
        setWorking(false); setRun(null); setEvents([]); setLocalUser(null);
        await onProjectRef.current();
      }
    }
  }

  // Sambung ke run yang masih berjalan (mis. halaman dimuat ulang saat AI bekerja).
  useEffect(() => {
    let alive = true;
    void fetchActiveRun(`${root}/run`).then((active) => {
      if (!alive || !active) return;
      void follow(() => authenticatedFetch(`${root}/run`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: active.id, action: active.status === "paused" ? "resume" : "continue" }),
      }), active);
    });
    return () => { alive = false; abortRef.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  function stage(files: File[]) {
    if (!files.length) return;
    for (const file of files) {
      const invalid = attachmentError(file, false);
      if (invalid) { setError(invalid); return; }
    }
    setPending((items) => [...items, ...files].slice(0, MAX_CHAT_ATTACHMENTS));
  }

  async function send(text: string) {
    const raw = text.trim();
    if ((!raw && !pending.length) || busy) return;
    // Teks sangat panjang (mis. kode yang ditempel) dikirim sebagai lampiran .txt.
    const long = splitLongMessage(raw, pending.filter((f) => f.name.startsWith("Teks tempel")).length + 1);
    const files = long.file ? [...pending, long.file] : pending;
    const message = long.message || `Saya melampirkan bahan: ${files.map((f) => f.name).join(", ")}. Pelajari isinya, lalu usulkan diagram yang diperlukan.`;
    setError(null);
    if (files.length) {
      setUploading(true);
      try {
        // Bahan proyek memakai simpan baca-ubah-tulis; unggah satu per satu.
        for (const file of files) await addDiagramMaterial(project.id, file);
        setPending([]);
        await onProjectRef.current();
      } catch (e) { setError(getErrorMessage(e)); setUploading(false); return; }
      setUploading(false);
    }
    setInput("");
    setLocalUser(message);
    await follow(() => authenticatedFetch(`${root}/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: message.slice(0, 4000), ...(activeDiagramId ? { activeDiagramId } : {}) }),
    }));
  }

  async function cancel() {
    if (!run) return;
    try { await controlRun(`${root}/run`, run.id, "cancel"); } catch (e) { setError(getErrorMessage(e)); }
  }

  async function removeMaterial(materialId: string) {
    try { await onProjectRef.current(await removeDiagramMaterial(project.id, materialId)); } catch (e) { setError(getErrorMessage(e)); }
  }

  return <aside aria-label="Chat AI Diagram" className="fixed inset-y-0 right-0 z-[1000] flex w-full flex-col border-l border-slate-200 bg-white shadow-2xl sm:w-[440px]">
    <header className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-white"><Bot className="h-4 w-4" /></div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-slate-900">Asisten Diagram</p>
        <p className="truncate text-xs text-slate-500">{project.title}</p>
      </div>
      <button type="button" onClick={onClose} aria-label="Tutup chat" className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
    </header>

    <div className="flex-1 overflow-y-auto px-4 py-4">
      <div className="space-y-4" aria-live="polite">
        {!messages.length && !localUser && <div className="rounded-2xl border border-dashed border-slate-300 p-4 text-sm leading-relaxed text-slate-600">
          <p className="font-bold text-slate-900">Ceritakan diagram yang Anda butuhkan</p>
          <p className="mt-1">Minta satu diagram secara langsung, atau lampirkan kode, ZIP proyek, dokumen, atau gambar diagram. Untuk bahan besar, AI membaca bahan dulu lalu mengusulkan daftar diagram untuk Anda setujui.</p>
        </div>}

        {project.plan && <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3 text-sm">
          <p className="flex items-center gap-1.5 font-bold text-indigo-900"><ListChecks className="h-4 w-4" /> Rencana diagram</p>
          {project.plan.summary && <p className="mt-1 text-xs text-indigo-900/80">{project.plan.summary}</p>}
          <ul className="mt-2 space-y-1.5">
            {project.plan.items.map((item) => {
              const done = doneKeys.has(item.key);
              const diagram = project.diagrams.find((d) => d.planKey === item.key);
              return <li key={item.key} className="flex items-start gap-2">
                {done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />}
                <div className="min-w-0">
                  {diagram ? <button type="button" onClick={() => onOpenDiagram(diagram.id)} className="text-left font-semibold text-indigo-700 underline-offset-2 hover:underline">{item.title}</button>
                    : <span className="font-semibold text-slate-800">{item.title}</span>}
                  <span className="ml-1 text-xs text-slate-500">({item.type})</span>
                  {item.scope && <p className="text-xs text-slate-600">{item.scope}</p>}
                </div>
              </li>;
            })}
          </ul>
        </div>}

        {messages.map((m) => m.role === "user" ? (
          <div key={m.id} className="flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-slate-900 px-3.5 py-2 text-sm text-white">{m.content}</div></div>
        ) : (
          <div key={m.id} className="flex gap-2.5">
            <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white"><Bot className="h-3.5 w-3.5" /></div>
            <div className="min-w-0 flex-1 text-sm leading-relaxed text-slate-900"><SimpleMarkdown text={m.content} /></div>
          </div>
        ))}
        {localUser && !(last?.role === "user" && last.content === localUser) && (
          <div className="flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-slate-900 px-3.5 py-2 text-sm text-white">{localUser}</div></div>
        )}
        {options.length > 0 && <div className="flex flex-wrap gap-2 pl-8">{options.map((option) => <button key={option} type="button" onClick={() => void send(option)} className="rounded-full border border-indigo-200 bg-white px-3.5 py-1.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50">{option}</button>)}</div>}
        {working && <AgentRunProgress run={run} events={events} startedAt={startedAt} lastBeatAt={lastBeatAt} onCancel={() => void cancel()} />}
        {uploading && <div role="status" className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Membaca lampiran...</div>}
        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        <div ref={bottom} />
      </div>
    </div>

    <div className="border-t border-slate-200 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
      {project.materials.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Bahan proyek">
        {project.materials.map((m) => <span key={m.id} className="inline-flex max-w-[200px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700">
          <FileText className="h-3 w-3 shrink-0 text-slate-400" /><span className="truncate" title={m.fileName}>{m.fileName}</span>
          <button type="button" disabled={busy} onClick={() => void removeMaterial(m.id)} aria-label={`Hapus bahan ${m.fileName}`} className="flex h-6 w-6 items-center justify-center text-slate-400 hover:text-red-600"><X className="h-3 w-3" /></button>
        </span>)}
      </div>}
      {!messages.length && <div className="mb-2 flex flex-wrap gap-1.5">{STARTERS.map((text) => <button key={text} type="button" disabled={busy} onClick={() => setInput(text)} className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{text}</button>)}</div>}
      <form
        onSubmit={(e) => { e.preventDefault(); void send(input); }}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files ?? []);
          if (files.length) { e.preventDefault(); stage(files); return; }
          const pasted = e.clipboardData.getData("text/plain");
          if (pasted.length > LONG_TEXT_CHARS) { e.preventDefault(); stage([textAttachment(pasted, pending.filter((f) => f.name.startsWith("Teks tempel")).length + 1)]); }
        }}
        className="rounded-2xl border border-slate-300 bg-white p-2 shadow-sm focus-within:border-slate-500"
      >
        {pending.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5 border-b border-slate-100 pb-2" aria-label="Lampiran belum dikirim">
          {pending.map((file, index) => <span key={`${file.name}-${index}`} className="inline-flex max-w-[200px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700">
            <FileText className="h-3 w-3 shrink-0 text-slate-400" /><span className="truncate" title={file.name}>{file.name}</span>
            <button type="button" disabled={busy} onClick={() => setPending((items) => items.filter((_, i) => i !== index))} aria-label={`Hapus lampiran ${file.name}`} className="flex h-6 w-6 items-center justify-center text-slate-400 hover:text-red-600"><X className="h-3 w-3" /></button>
          </span>)}
        </div>}
        <div className="flex items-end gap-1.5">
          <label className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 ${busy ? "pointer-events-none opacity-50" : "cursor-pointer"}`} title="Lampirkan kode, ZIP, dokumen, atau gambar">
            <Paperclip className="h-4 w-4" /><span className="sr-only">Lampirkan bahan</span>
            <input type="file" className="hidden" accept={ACCEPT} multiple disabled={busy} onChange={(e) => { stage(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          </label>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }}
            rows={2}
            disabled={busy}
            placeholder="Tulis permintaan atau revisi… (Enter kirim)"
            aria-label="Pesan untuk AI diagram"
            className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent px-1.5 py-2 text-sm outline-none"
          />
          <button type="submit" aria-label="Kirim pesan" disabled={busy || (!input.trim() && !pending.length)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 disabled:bg-slate-300">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </form>
    </div>
  </aside>;
}
