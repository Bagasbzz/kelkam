'use client';

import { getErrorMessage } from "@/lib/errors";
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { DiagramNode, DiagramEdge, NodeType, DiagramType } from '@/lib/types/diagram';
import { DIAGRAM_TYPES, isDiagramType } from '@/lib/types/diagram';
import { isStructuralType } from '@/lib/uml/structure';
import { isStructuralNode } from '@/lib/uml/structure-shapes';
import StructureControls from '@/components/diagram/StructureControls';
import DiagramCanvas from '@/components/diagram/DiagramCanvas';
import SequenceControls from '@/components/diagram/SequenceControls';
import { isSequenceNode } from '@/lib/uml/sequence';
import styles from './uml.module.css';
import { Zap, CheckCircle2, Square, HelpCircle, BrainCircuit, X, Upload, Loader2 } from 'lucide-react';
import { autoLayoutDiagram, validateDiagramData, inferDiagramTypeFromPrompt } from '@/lib/uml/diagram-guard';
import { fitTerminators, lifelineWidth, nodeSizeFor, wrapTerminatorText } from '@/lib/uml/node-size';
import { LANE_WIDTH, resolveLaneWidth, sequenceGap } from '@/lib/uml/theme';
import { authenticatedFetch } from "@/components/AuthProvider";
import { advanceArtifact } from '@/lib/studio/engine';
import { loadStudioWorkspace, saveStudioWorkspace } from '@/lib/studio/project-store';

interface DiagramMeta {
  title?: string;
  lanes: string[];
  /**
   * Lebar lane posisi node. Diisi LANE_WIDTH saat layout dibuat ulang di sini;
   * kosong untuk diagram lama → DiagramCanvas/render-svg mendeteksi dari posisi node.
   */
  laneWidth?: number;
  reportDiagramId?: string;
  /** Sesi penyusun laporan (server) asal diagram; jika ada, persetujuan dikirim ke server. */
  reportSessionId?: string;
  reportContext?: {
    studioProjectId?: string;
    reportTitle?: string;
    topic?: string;
    projectType?: string;
    course?: string;
    citationStyle?: string;
    sources?: { title: string; preview: string }[];
    specificationVersion?: number;
  };
}

interface UmlApiPayload {
  success?: boolean;
  needsClarification?: boolean;
  error?: string;
  /** Jenis kegagalan dari server (truncated, timeout, quality, provider-busy, ...). */
  errorCode?: string;
  /** Daftar masalah validasi dalam bahasa biasa (diagram tidak lolos pemeriksaan). */
  problems?: unknown;
  clarification?: string;
  clarificationQuestions?: string[];
  qualityNotes?: string[];
  analysisSummary?: string;
  data?: {
    nodes?: unknown;
    edges?: unknown;
    lanes?: unknown;
    title?: string;
  };
  spec?: {
    lanes?: unknown;
    title?: string;
  };
  validation?: {
    errors?: unknown;
    warnings?: unknown;
  };
}

interface LegacyReportDiagram {
  id: string;
  title?: string;
  caption?: string;
  [key: string]: unknown;
}

const supportedNodeTypes = new Set<NodeType>([
  'start',
  'end',
  'process',
  'decision',
  'actor',
  'usecase',
  'system',
  'activity',
  'fork',
  'join',
  'lifeline',
  'activation',
  'fragment',
  'note',
  'ref',
  'class', 'state', 'initial', 'final', 'entity', 'component', 'interface', 'device', 'execution', 'artifact',
]);

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isLegacyReportDiagram = (value: unknown): value is LegacyReportDiagram => (
  isRecord(value) && typeof value.id === 'string'
);

const stringList = (value: unknown) => (
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : []
);

/** Batas gambar referensi, sama dengan /api/ai/analyze-uml-image. */
const REFERENCE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const REFERENCE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

async function readUmlApiPayload(response: Response): Promise<UmlApiPayload> {
  const raw = await response.text();
  if (!raw) return { success: false, error: `Server mengembalikan respons kosong (${response.status}).` };
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed as UmlApiPayload : { success: false, error: 'Format respons server tidak valid.' };
  } catch {
    // Body non-JSON (biasanya halaman error LiteSpeed/Passenger saat request diputus hosting).
    const hint = response.status >= 500
      ? 'Server memutus permintaan sebelum AI selesai. Coba lagi, persempit deskripsi, atau pakai mode "Tanya Dulu".'
      : `Respons server tidak dapat dibaca (${response.status}).`;
    return { success: false, error: hint };
  }
}

type UmlStreamEvent =
  | { type: 'status'; text: string; phase: string }
  | { type: 'partial'; data: UmlApiPayload['data']; count: number }
  | { type: 'result'; status: number; payload: UmlApiPayload };

/**
 * Baca respons NDJSON dari `/api/ai/generate-uml?stream=1`.
 * Kalau server tidak streaming (content-type JSON biasa), fallback ke payload tunggal.
 */
async function readUmlStream(
  response: Response,
  onEvent: (event: UmlStreamEvent) => void,
): Promise<{ status: number; payload: UmlApiPayload }> {
  const contentType = response.headers.get('content-type') || '';
  if (!response.body || !contentType.includes('ndjson')) {
    return { status: response.status, payload: await readUmlApiPayload(response) };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let final: { status: number; payload: UmlApiPayload } | null = null;
  const handleLine = (line: string) => {
    if (!line.trim()) return;
    let event: unknown;
    try { event = JSON.parse(line); } catch { return; }
    if (!isRecord(event) || typeof event.type !== 'string') return;
    if (event.type === 'result' && isRecord(event.payload)) {
      final = { status: typeof event.status === 'number' ? event.status : 200, payload: event.payload as UmlApiPayload };
      return;
    }
    onEvent(event as UmlStreamEvent);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      handleLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
    }
  }
  if (buffer.trim()) handleLine(buffer);
  return final ?? { status: 502, payload: { success: false, error: 'Koneksi ke server terputus sebelum AI selesai. Coba lagi.' } };
}

function normalizeApiEdges(value: unknown): DiagramEdge[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).flatMap((edge, index) => {
    const fromId = typeof edge.fromId === 'string' ? edge.fromId : '';
    const toId = typeof edge.toId === 'string' ? edge.toId : '';
    if (!fromId || !toId) return [];
    const direction = edge.direction === 'right' || edge.direction === 'left' || edge.direction === 'bottom' || edge.direction === 'straight'
      ? edge.direction
      : undefined;
    return [{
      id: typeof edge.id === 'string' && edge.id ? edge.id : `edge-api-${index + 1}`,
      fromId,
      toId,
      label: typeof edge.label === 'string' ? edge.label : undefined,
      dashed: edge.dashed === true,
      direction,
      y: typeof edge.y === 'number' && Number.isFinite(edge.y) ? edge.y : undefined,
      kind: edge.kind === 'sync' || edge.kind === 'async' || edge.kind === 'return' || edge.kind === 'create' || edge.kind === 'destroy' ? edge.kind : undefined,
      relation: typeof edge.relation === 'string' ? edge.relation as DiagramEdge['relation'] : undefined,
      fromCardinality: typeof edge.fromCardinality === 'string' ? edge.fromCardinality : undefined,
      toCardinality: typeof edge.toCardinality === 'string' ? edge.toCardinality : undefined,
    }];
  });
}

/** Buang edge yang ujungnya tidak ada di daftar node (sisa dari proyek lain / stream yang terpotong). */
function dropOrphanEdges(nodes: DiagramNode[], edges: DiagramEdge[]): DiagramEdge[] {
  const ids = new Set(nodes.map((n) => n.id));
  return edges.filter((e) => ids.has(e.fromId) && ids.has(e.toId));
}

function normalizeApiNodes(
  value: unknown,
  diagramType: DiagramType,
  wrapText: (text: string, maxCharsPerLine: number) => string[],
): DiagramNode[] {
  if (!Array.isArray(value)) return [];
  const charsPerLine = diagramType === 'usecase' || diagramType === 'sequence' ? 18 : 20;
  const records = value.filter(isRecord);
  // Kepala lifeline tidak boleh lebih lebar dari jarak antar lifeline.
  const lifelineCount = records.filter((node) => node.type === 'lifeline').length;
  const lifelineMax = sequenceGap(lifelineCount) - 12;

  return records.map((node, index) => {
    const rawType = typeof node.type === 'string' ? node.type as NodeType : 'process';
    const type = supportedNodeTypes.has(rawType) ? rawType : 'process';
    const text = typeof node.text === 'string' ? node.text.trim().slice(0, 400) : '';
    const isTerminator = type === 'start' || type === 'end';
    const terminatorLabel = text || (type === 'start' ? 'Mulai' : 'Selesai');
    const lines = isTerminator ? wrapTerminatorText(terminatorLabel) : wrapText(text, charsPerLine);
    // Ukuran dari font target (theme) dengan aturan auto-fit yang sama dengan renderer.
    let { width, height } = nodeSizeFor(type, isTerminator ? terminatorLabel : text || `Elemen ${index + 1}`);
    if (type === 'lifeline') {
      width = lifelineWidth(text, lifelineMax);
      height = typeof node.height === 'number' && Number.isFinite(node.height) && node.height > 0 ? node.height : 420;
    }
    if ((isSequenceNode({ type }) && type !== 'lifeline') || isStructuralNode({ type } as DiagramNode)) {
      width = typeof node.width === 'number' && Number.isFinite(node.width) && node.width > 0 ? node.width : width;
      height = typeof node.height === 'number' && Number.isFinite(node.height) && node.height > 0 ? node.height : height;
    }

    return {
      id: typeof node.id === 'string' && node.id ? node.id : `node-api-${index + 1}`,
      type,
      text: type === 'activation' ? '' : text || `Elemen ${index + 1}`,
      lines: lines.length ? lines : [`Elemen ${index + 1}`],
      width,
      height,
      x: typeof node.x === 'number' && Number.isFinite(node.x) ? node.x : 500,
      y: typeof node.y === 'number' && Number.isFinite(node.y) ? node.y : 100,
      lane: typeof node.lane === 'string' ? node.lane : undefined,
      side: node.side === 'right' || node.side === 'center' ? node.side : node.side === 'left' ? 'left' : undefined,
      yes: typeof node.yes === 'string' ? node.yes : undefined,
      no: typeof node.no === 'string' ? node.no : undefined,
      pinned: node.pinned === true,
      participantKind: node.participantKind === 'actor' || node.participantKind === 'boundary' || node.participantKind === 'control' || node.participantKind === 'entity' || node.participantKind === 'database' ? node.participantKind : 'participant',
      created: node.created === true,
      destroyed: node.destroyed === true,
      attachTo: Array.isArray(node.attachTo) ? node.attachTo.filter((value): value is string => typeof value === 'string') : undefined,
      depth: typeof node.depth === 'number' ? node.depth : undefined,
      fragmentKind: node.fragmentKind === 'alt' || node.fragmentKind === 'opt' || node.fragmentKind === 'loop' || node.fragmentKind === 'par' || node.fragmentKind === 'break' || node.fragmentKind === 'critical' ? node.fragmentKind : undefined,
      operands: Array.isArray(node.operands) ? node.operands.filter(isRecord).map((operand) => ({ guard: typeof operand.guard === 'string' ? operand.guard : '', y: typeof operand.y === 'number' ? operand.y : 0 })) : undefined,
      attributes: stringList(node.attributes),
      operations: stringList(node.operations),
      stereotype: typeof node.stereotype === 'string' ? node.stereotype : undefined,
      parentId: typeof node.parentId === 'string' ? node.parentId : undefined,
    };
  });
}

const IconUndo = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>;
const IconRedo = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13"/></svg>;
const IconDownload = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>;
const IconSave = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>;
const IconLayout = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>;

export default function UMLBuilder() {
  const [diagramType, setDiagramType] = useState<DiagramType>('flowchart');
  const [nodes, setNodes] = useState<DiagramNode[]>([]);
  const [edges, setEdges] = useState<DiagramEdge[]>([]);
  const [newNodeType, setNewNodeType] = useState<NodeType>('process');
  const [newNodeText, setNewNodeText] = useState('');
  const [parentId, setParentId] = useState<string>('');
  const [branchType, setBranchType] = useState<'main' | 'yes' | 'no'>('main');
  const [history, setHistory] = useState<{ nodes: DiagramNode[]; edges: DiagramEdge[] }[]>([]);
  const [redoStack, setRedoStack] = useState<{ nodes: DiagramNode[]; edges: DiagramEdge[] }[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(100);

  const [nodeSide, setNodeSide] = useState<'left' | 'right' | 'center'>('left');
  const [isDashed, setIsDashed] = useState(false);
  const [selectedActorIds, setSelectedActorIds] = useState<string[]>([]);
  const [layoutMode, setLayoutMode] = useState<'top-bottom' | 'side-by-side'>('top-bottom');
  const [sidebarWidth, setSidebarWidth] = useState(380);

  const [isResizing, setIsResizing] = useState(false);


  const [connectMode, setConnectMode] = useState(false);
  const [connectFromId, setConnectFromId] = useState<string | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiClarification, setAiClarification] = useState('');
  const [aiClarificationQuestions, setAiClarificationQuestions] = useState<string[]>([]);
  const [aiClarificationAnswers, setAiClarificationAnswers] = useState<string[]>([]);
  const [aiMode, setAiMode] = useState<'direct' | 'clarify'>('direct');
  const [aiStatusText, setAiStatusText] = useState('');
  const [aiElapsed, setAiElapsed] = useState(0);
  const [aiPartialCount, setAiPartialCount] = useState(0);
  const [aiError, setAiError] = useState('');
  /** Rincian penyebab gagal (masalah validasi dalam bahasa biasa), tampil di bawah pesan error. */
  const [aiProblems, setAiProblems] = useState<string[]>([]);
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);
  const [isGeneratingAI, setIsGeneratingAI] = useState(false);
  const [isAnalyzingImage, setIsAnalyzingImage] = useState(false);
  const [umlReferenceImage, setUmlReferenceImage] = useState<File | null>(null);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [diagramMeta, setDiagramMeta] = useState<DiagramMeta>({ lanes: [] });
  const [isApprovingToReport, setIsApprovingToReport] = useState(false);
  const [isStorageHydrated, setIsStorageHydrated] = useState(false);
  const loadedPrefillRef = useRef(false);
  const diagramTypeRef = useRef<DiagramType>(diagramType);
  diagramTypeRef.current = diagramType;
  // handleSwitchDiagram dideklarasikan di bawah; ref agar bisa dipakai dari handleGenerateAI.
  const switchDiagramRef = useRef<(type: DiagramType) => void>(() => {});
  const aiNeedsAnswers = aiClarificationQuestions.some((_, index) => !(aiClarificationAnswers[index] || '').trim());

  // Stopwatch selama AI jalan, supaya user tahu waktu berjalan dan bukan hang.
  useEffect(() => {
    if (!isGeneratingAI) return;
    const startedAt = Date.now();
    setAiElapsed(0);
    const timer = setInterval(() => setAiElapsed(Math.floor((Date.now() - startedAt) / 1000)), 500);
    return () => clearInterval(timer);
  }, [isGeneratingAI]);

  const wrapText = useCallback((text: string, maxCharsPerLine: number) => {
    const words = text.split(' ');
    const lines: string[] = [];
    let currentLine = words[0];
    for (let i = 1; i < words.length; i++) {
      if (currentLine.length + words[i].length + 1 <= maxCharsPerLine) {
        currentLine += ' ' + words[i];
      } else {
        lines.push(currentLine);
        currentLine = words[i];
      }
    }
    lines.push(currentLine);
    if (lines.length > 5) {
      const truncated = lines.slice(0, 5);
      truncated[4] = truncated[4].substring(0, maxCharsPerLine - 3) + '...';
      return truncated;
    }
    return lines;
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }, []);

  const resetAiSession = useCallback(() => {
    setAiClarification('');
    setAiClarificationQuestions([]);
    setAiClarificationAnswers([]);
    setAiStatusText('');
    setAiError('');
    setAiProblems([]);
    setAiWarnings([]);
    setUmlReferenceImage(null);
  }, []);

  const matchesDecisionLabel = useCallback((label: string | undefined, kind: 'yes' | 'no') => {
    const normalized = (label || '').trim().toLowerCase();
    return kind === 'yes'
      ? normalized === 'yes' || normalized === 'ya'
      : normalized === 'no' || normalized === 'tidak';
  }, []);

  const saveToHistory = useCallback(() => {
    setHistory((prev) => [...prev, { nodes: [...nodes], edges: [...edges] }]);
    setRedoStack([]);
  }, [nodes, edges]);

  const handleGenerateAI = useCallback(async () => {
    if (!aiPrompt.trim()) return;
    if (aiMode === 'clarify' && aiClarificationQuestions.length > 0) {
      const missingAnswer = aiClarificationQuestions.some((_, index) => !(aiClarificationAnswers[index] || '').trim());
      if (missingAnswer) {
        showToast('Isi dulu jawaban untuk pertanyaan AI.');
        return;
      }
    }
    setIsGeneratingAI(true);
    setAiWarnings([]);
    setAiError('');
    setAiProblems([]);
    setAiPartialCount(0);
    setAiStatusText(aiMode === 'clarify' && aiClarificationQuestions.length === 0 ? 'Menghubungi AI untuk menyusun pertanyaan…' : 'Menghubungi AI…');
    showToast('AI sedang menyusun diagram...');
    // Tipe yang disebut di prompt menang atas dropdown; pindahkan kanvas ke tipe itu.
    const inferredType = inferDiagramTypeFromPrompt(aiPrompt);
    if (inferredType && inferredType !== diagramType) {
      switchDiagramRef.current(inferredType);
      diagramTypeRef.current = inferredType;
      showToast(`Tipe diagram diganti ke ${inferredType} sesuai permintaan.`);
    }
    const dt = inferredType || diagramType;
    const snapshotBeforeAi = inferredType && inferredType !== diagramType
      ? { nodes: [] as DiagramNode[], edges: [] as DiagramEdge[], meta: { ...diagramMeta, title: undefined, lanes: [] } }
      : { nodes, edges, meta: diagramMeta };
    let partialShown = false;
    // Jika user pindah tipe diagram saat stream berjalan, hasil AI tidak boleh ditulis ke tipe lain.
    const stillSameType = () => diagramTypeRef.current === dt;
    try {
      const existingSummary = nodes.length > 0 && dt === diagramType ? {
        nodeCount: nodes.length,
        edgeCount: edges.length,
        nodes: nodes.slice(0, 12).map((n) => ({ id: n.id, type: n.type, text: n.text })),
      } : null;

      const res = await authenticatedFetch('/api/ai/generate-uml?stream=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: aiPrompt,
          diagramType: dt,
          existingSummary,
          reportContext: diagramMeta.reportContext,
          generationMode: aiMode,
          clarificationQuestions: aiClarificationQuestions,
          clarificationAnswers: aiClarificationAnswers,
          clarificationContext: aiClarificationQuestions.map((question, index) => `${question}\nJawaban: ${aiClarificationAnswers[index] || ''}`).join('\n\n'),
        })
      });
      const { status: resStatus, payload: data } = await readUmlStream(res, (event) => {
        if (event.type === 'status') {
          if (event.text) setAiStatusText(event.text);
          return;
        }
        if (event.type === 'partial' && event.data) {
          if (!stillSameType()) return;
          // Gambar langsung apa yang sudah ditulis AI, sebelum spec selesai.
          const partialNodes = normalizeApiNodes(event.data.nodes, dt, wrapText);
          const partialEdges = dropOrphanEdges(partialNodes, normalizeApiEdges(event.data.edges));
          if (!partialNodes.length) return;
          if (!partialShown) { saveToHistory(); partialShown = true; setIsAiModalOpen(false); }
          setAiPartialCount(event.count);
          setAiStatusText(`AI menulis elemen ke-${event.count}: "${partialNodes[partialNodes.length - 1]?.text ?? ''}"`);
          setNodes(autoLayoutDiagram(partialNodes, partialEdges, dt, stringList(event.data.lanes)));
          setEdges(partialEdges);
          setDiagramMeta((prev) => ({ ...prev, title: event.data?.title || prev.title, lanes: stringList(event.data?.lanes), laneWidth: LANE_WIDTH }));
        }
      });
      const resOk = resStatus >= 200 && resStatus < 300;
      if (!stillSameType()) {
        showToast('Tipe diagram diganti saat AI berjalan; hasil AI diabaikan.');
        return;
      }
      const restoreSnapshot = () => {
        if (!partialShown) return;
        setNodes(snapshotBeforeAi.nodes);
        setEdges(snapshotBeforeAi.edges);
        setDiagramMeta(snapshotBeforeAi.meta);
        setIsAiModalOpen(true);
      };
      if (!resOk && !data.needsClarification) {
        restoreSnapshot();
        setAiError(data.error || `Gagal menghubungi AI (HTTP ${resStatus}).`);
        setAiProblems(stringList(data.problems));
        showToast(data.errorCode === 'quality' ? 'Diagram belum lolos pemeriksaan. Lihat rincian masalah.' : (data.error || `Gagal menghubungi AI (${resStatus}).`));
        return;
      }
      if (data.needsClarification) {
        restoreSnapshot();
        const nextQuestions = Array.isArray(data.clarificationQuestions) && data.clarificationQuestions.length
          ? data.clarificationQuestions
          : [data.clarification || 'Tambahkan detail alur, aktor, dan kondisi penting yang harus masuk diagram.'];
        setAiClarification(data.clarification || nextQuestions[0]);
        setAiClarificationQuestions(nextQuestions);
        setAiClarificationAnswers((prev) => nextQuestions.map((_question: string, index: number) => prev[index] || ''));
        setAiWarnings(stringList(data.validation?.warnings));
        setAiProblems(stringList(data.problems));
        showToast('AI butuh detail tambahan dulu.');
        return;
      }

      const generatedData = data.data;
      if (data.success && generatedData) {
        if (!partialShown) saveToHistory();
        setAiClarification('');
        setAiClarificationQuestions([]);
        setAiClarificationAnswers([]);
        const serverWarnings = stringList(data.validation?.warnings);
        setAiWarnings(serverWarnings.length ? serverWarnings : stringList(data.qualityNotes));
        setAiStatusText('');
        const returnedLanes = stringList(generatedData.lanes).length ? stringList(generatedData.lanes) : stringList(data.spec?.lanes);
        const generatedNodes = normalizeApiNodes(generatedData.nodes, dt, wrapText);
        const nextEdges = dropOrphanEdges(generatedNodes, normalizeApiEdges(generatedData.edges));
        const renderValidation = validateDiagramData(generatedNodes, nextEdges, dt);
        if (!renderValidation.ok) {
          restoreSnapshot();
          setAiError('Hasil AI belum lolos pemeriksaan relasi di editor. Ubah permintaan sesuai rincian masalah lalu coba lagi.');
          setAiProblems(renderValidation.errors);
          showToast('Diagram ditahan karena relasinya belum valid.');
          return;
        }
        const autoLaidOutNodes = autoLayoutDiagram(generatedNodes, nextEdges, dt, returnedLanes);
        setNodes(autoLaidOutNodes);
        setEdges(nextEdges);
        setDiagramMeta((prev) => ({
          ...prev,
          title: generatedData.title || data.spec?.title || prev.title,
          lanes: returnedLanes,
          laneWidth: LANE_WIDTH,
        }));
        setIsAiModalOpen(false);
        showToast('Diagram AI berhasil dibuat dan lolos pemeriksaan.');
      } else {
        restoreSnapshot();
        setAiError(data.error || 'AI tidak mengembalikan diagram. Coba perjelas kebutuhan atau ulangi.');
        setAiProblems(stringList(data.problems));
        showToast(data.error || 'Gagal membuat diagram.');
      }
    } catch (error) {
      if (!stillSameType()) return;
      if (partialShown) {
        setNodes(snapshotBeforeAi.nodes);
        setEdges(snapshotBeforeAi.edges);
        setDiagramMeta(snapshotBeforeAi.meta);
        setIsAiModalOpen(true);
      }
      setAiError(error instanceof Error && error.message ? `Gangguan koneksi: ${error.message}` : 'Terjadi gangguan saat menghubungi AI.');
      showToast('Terjadi gangguan saat menghubungi AI.');
    } finally {
      setAiStatusText('');
      setAiPartialCount(0);
      setIsGeneratingAI(false);
    }
  }, [aiClarificationAnswers, aiClarificationQuestions, aiMode, aiPrompt, diagramMeta, diagramType, edges, nodes, saveToHistory, showToast, wrapText]);

  const handleAnalyzeReferenceImage = useCallback(async () => {
    if (!umlReferenceImage) return;
    // Sama dengan batas server (/api/ai/analyze-uml-image): PNG/JPEG/WebP, maksimal 5 MB.
    if (!REFERENCE_IMAGE_TYPES.includes(umlReferenceImage.type)) {
      setAiError('Gambar referensi harus PNG, JPEG, atau WebP.');
      showToast('Gambar referensi harus PNG, JPEG, atau WebP.');
      return;
    }
    if (umlReferenceImage.size > REFERENCE_IMAGE_MAX_BYTES) {
      setAiError('Ukuran gambar referensi maksimal 5 MB. Perkecil atau potong gambarnya.');
      showToast('Ukuran gambar maksimal 5 MB.');
      return;
    }
    setIsAnalyzingImage(true);
    setAiError('');
    setAiProblems([]);
    setAiClarification('');
    setAiClarificationQuestions([]);
    setAiClarificationAnswers([]);
    setAiWarnings([]);
    setAiStatusText('AI sedang membaca struktur diagram referensi...');
    setToast('AI sedang menganalisis diagram referensi...');
    try {
      const formData = new FormData();
      formData.append('file', umlReferenceImage);
      formData.append('diagramType', diagramType);
      if (aiPrompt.trim()) formData.append('prompt', aiPrompt.trim());

      const res = await authenticatedFetch('/api/ai/analyze-uml-image', {
        method: 'POST',
        body: formData,
      });
      const data = await readUmlApiPayload(res);
      const analysisData = data.data;
      if (!res.ok || !data.success || !analysisData) {
        setAiError(data.error || `Gagal membaca gambar diagram (HTTP ${res.status}). Coba gambar yang lebih jelas.`);
        setAiProblems(stringList(data.problems));
        if (data.analysisSummary) setAiClarification(`Isi gambar yang terbaca: ${data.analysisSummary}`);
        showToast('Gagal membaca gambar diagram. Lihat rincian di panel AI.');
        return;
      }

      const returnedLanes = stringList(analysisData.lanes);
      const parsedNodes = normalizeApiNodes(analysisData.nodes, diagramType, wrapText);
      const nextEdges = normalizeApiEdges(analysisData.edges);
      const referenceValidation = validateDiagramData(parsedNodes, nextEdges, diagramType);
      if (!referenceValidation.ok) {
        setAiError('Struktur hasil pembacaan gambar belum valid. Gunakan gambar yang lebih jelas atau tambahkan deskripsi.');
        setAiProblems(referenceValidation.errors);
        showToast('Hasil gambar ditahan karena relasinya belum valid.');
        return;
      }

      saveToHistory();
      const nextNodes = autoLayoutDiagram(parsedNodes, nextEdges, diagramType, returnedLanes);
      setNodes(nextNodes);
      setEdges(nextEdges);
      setDiagramMeta((prev) => ({ ...prev, title: analysisData.title || prev.title, lanes: returnedLanes, laneWidth: LANE_WIDTH }));
      setAiClarification(data.analysisSummary || 'Diagram referensi berhasil dibaca dan dirapikan ulang.');
      setAiWarnings(Array.from(new Set([
        ...stringList(data.validation?.warnings),
        ...referenceValidation.warnings,
      ])));
      showToast('Diagram referensi berhasil diubah ke versi KeluhKampus.');
    } catch (error) {
      setAiError(error instanceof Error && error.message ? `Gangguan koneksi saat mengirim gambar: ${error.message}` : 'Terjadi gangguan saat menganalisis gambar diagram.');
      showToast('Terjadi gangguan saat menganalisis gambar UML.');
    } finally {
      setAiStatusText('');
      setIsAnalyzingImage(false);
    }
  }, [aiPrompt, diagramType, saveToHistory, showToast, umlReferenceImage, wrapText]);

  const handleNudge = useCallback((id: string, dx: number, dy: number) => {
    if (diagramType === 'sequence' && nodes.find((n) => n.id === id)?.type === 'lifeline') {
      setNodes((prev) => prev.map((n) => n.id === id || n.attachTo?.includes(id) ? { ...n, x: n.x + dx } : n));
      return;
    }
    setNodes(prev => prev.map(n => n.id === id ? {
      ...n,
      offsetX: (n.offsetX || 0) + dx,
      offsetY: (n.offsetY || 0) + dy
    } : n));
  }, [diagramType, nodes]);

  // --- Layout Engine ---
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!nodes.length || nodes.every((node) => node.pinned)) return;
      const nextNodes = autoLayoutDiagram(nodes, edges, diagramType, diagramMeta.lanes);
      const changed = nextNodes.some((node, index) => {
        const prev = nodes[index];
        return !prev || prev.x !== node.x || prev.y !== node.y || prev.offsetX !== node.offsetX || prev.offsetY !== node.offsetY;
      });
      if (changed) {
        setNodes(nextNodes);
        // Posisi baru dihitung dengan lebar lane tema saat ini.
        setDiagramMeta((prev) => (prev.laneWidth === LANE_WIDTH ? prev : { ...prev, laneWidth: LANE_WIDTH }));
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [nodes, edges, diagramMeta.lanes, diagramType]);

  const handleAutoLayout = useCallback(() => {
    if (!nodes.length) {
      showToast('Belum ada elemen untuk dirapikan.');
      return;
    }
    saveToHistory();
    setNodes(autoLayoutDiagram(
      nodes,
      edges,
      diagramType,
      diagramMeta.lanes,
    ));
    setDiagramMeta((prev) => ({ ...prev, laneWidth: LANE_WIDTH }));
    showToast('Layout diagram berhasil dirapikan.');
  }, [diagramMeta.lanes, diagramType, edges, nodes, saveToHistory, showToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!localStorage.getItem('uml-onboarding-seen')) {
        setShowOnboarding(true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const prefill = localStorage.getItem('uml-ai-prefill');
      if (!prefill) return;

      try {
        const parsed = JSON.parse(prefill);
        if (parsed.prompt) setAiPrompt(parsed.prompt);
        if (isDiagramType(parsed.diagramType)) {
          setDiagramType(parsed.diagramType);
        }
        loadedPrefillRef.current = true;
        const restoredNodes = fitTerminators(Array.isArray(parsed.diagramData?.nodes) ? parsed.diagramData.nodes as DiagramNode[] : []);
        const restoredEdges = Array.isArray(parsed.diagramData?.edges) ? parsed.diagramData.edges : [];
        setNodes(restoredNodes);
        setEdges(restoredEdges);
        setSelectedNodeId(null);
        const restoredLanes = Array.isArray(parsed.diagramData?.meta?.lanes)
          ? parsed.diagramData.meta.lanes
          : Array.from(new Set(restoredNodes.map((node: DiagramNode) => node.lane).filter(Boolean))) as string[];
        const restoredLaneWidth = parsed.diagramData?.meta?.laneWidth;
        setDiagramMeta({
          title: parsed.diagramData?.meta?.title || parsed.title,
          lanes: restoredLanes,
          // Diagram lama tanpa laneWidth → dideteksi dari posisi node di DiagramCanvas.
          laneWidth: typeof restoredLaneWidth === 'number' && Number.isFinite(restoredLaneWidth) ? restoredLaneWidth : undefined,
          reportDiagramId: parsed.reportDiagramId,
          reportSessionId: typeof parsed.reportSessionId === 'string' ? parsed.reportSessionId : undefined,
          reportContext: parsed.reportContext,
        });
        setIsAiModalOpen(restoredNodes.length === 0);
        setAiClarification('');
        localStorage.removeItem('uml-ai-prefill');
      } catch (error) {
        console.error('Failed to load UML prefill:', error);
        localStorage.removeItem('uml-ai-prefill');
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const handleToggleActorSelection = useCallback((actorId: string) => {
    setSelectedActorIds(prev =>
      prev.includes(actorId) ? prev.filter(id => id !== actorId) : [...prev, actorId]
    );
  }, []);

  const handleNodeDragStart = useCallback(() => {
    saveToHistory();
  }, [saveToHistory]);

  const handleNodeDrag = useCallback((id: string, newX: number, newY: number) => {
    setNodes(prev => {
      const source = prev.find((n) => n.id === id);
      const dx = Math.max(0, newX) - (source?.x ?? 0);
      const dy = Math.max(0, newY) - (source?.y ?? 0);
      const descendants = new Set([id]);
      if (diagramType === 'deployment') {
        for (let i = 0; i < prev.length; i += 1) {
          prev.forEach((node) => {
            if (node.parentId && descendants.has(node.parentId)) descendants.add(node.id);
          });
        }
      }
      return prev.map(n => {
        if (diagramType === 'sequence' && source?.type === 'lifeline') {
          if (n.id === id || n.attachTo?.includes(id)) return { ...n, x: n.x + dx, pinned: true };
          return n;
        }
        if (diagramType === 'deployment' && descendants.has(n.id)) return { ...n, x: n.x + dx, y: n.y + dy, pinned: true };
        if (n.id !== id) return n;
        const y = Math.max(0, newY);
        return { ...n, x: Math.max(0, newX), y, operands: n.operands?.map((o) => ({ ...o, y: o.y + y - n.y })), pinned: true };
      });
    });
  }, [diagramType]);

  const handleNodeResizeStart = useCallback(() => {
    saveToHistory();
  }, [saveToHistory]);

  const handleNodeResize = useCallback((id: string, newWidth: number, newHeight: number) => {
    setNodes(prev => prev.map(n => {


      if (n.id !== id) return n;
      const CHARS_PER_LINE = Math.max(10, Math.floor(newWidth / 9));
      const words = n.text.split(' ');
      const lines: string[] = [];
      let currentLine = words[0] || '';
      for (let i = 1; i < words.length; i++) {
        if (currentLine.length + words[i].length + 1 <= CHARS_PER_LINE) {
          currentLine += ' ' + words[i];
        } else {
          lines.push(currentLine);
          currentLine = words[i];
        }
      }
      lines.push(currentLine);
      return { ...n, width: newWidth, height: newHeight, lines, pinned: true };
    }));
  }, []);

  const handleNodeClick = useCallback((id: string) => {
    if (connectMode) {
      if (isStructuralType(diagramType)) { showToast('Gunakan panel relasi untuk memilih notasi hubungan.'); setConnectMode(false); return; }
      if (diagramType === 'sequence') { showToast('Gunakan panel Simbol Sequence untuk menambahkan pesan berurutan.'); setConnectMode(false); return; }
      if (!connectFromId) {
        setConnectFromId(id);
        showToast('Sekarang pilih elemen tujuan.');
      } else {
        if (connectFromId !== id) {
          saveToHistory();
          const newEdge: DiagramEdge = {
            id: `edge-${Date.now()}`,
            fromId: connectFromId,
            toId: id,
            dashed: isDashed,
          };
          setEdges(prev => [...prev, newEdge]);
          showToast('Koneksi berhasil dibuat.');
        }
        setConnectFromId(null);
        setConnectMode(false);
      }
    } else {
      setSelectedNodeId(prev => prev === id ? null : id);
    }
  }, [connectMode, connectFromId, diagramType, isDashed, showToast, saveToHistory]);

  const resize = useCallback((e: MouseEvent) => {
    if (isResizing) {
      const newWidth = e.clientX;
      if (newWidth > 200 && newWidth < 600) setSidebarWidth(newWidth);
    }
  }, [isResizing]);

  const stopResizing = useCallback(() => setIsResizing(false), []);
  const startResizing = useCallback((e: React.MouseEvent) => { setIsResizing(true); e.preventDefault(); }, []);

  useEffect(() => {
    if (isResizing) {
      window.addEventListener('mousemove', resize);
      window.addEventListener('mouseup', stopResizing);
    } else {
      window.removeEventListener('mousemove', resize);
      window.removeEventListener('mouseup', stopResizing);
    }
    return () => {
      window.removeEventListener('mousemove', resize);
      window.removeEventListener('mouseup', stopResizing);
    };
  }, [isResizing, resize, stopResizing]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (diagramType === 'usecase') {
        setNewNodeType('actor');
        setParentId('');
      } else if (diagramType === 'flowchart') {
        setNewNodeType('process');
        setParentId('');
      } else if (diagramType === 'activity') {
        setNewNodeType('activity');
        setParentId('');
      } else if (diagramType === 'sequence') {
        setNewNodeType('lifeline');
        setParentId('');
      } else if (isStructuralType(diagramType)) {
        setNewNodeType(diagramType === 'erd' ? 'entity' : diagramType === 'deployment' ? 'device' : diagramType);
        setParentId('');
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [diagramType]);

  const [projects, setProjects] = useState<Record<DiagramType, { nodes: DiagramNode[]; edges: DiagramEdge[] }>>({
    flowchart: { nodes: [], edges: [] },
    usecase: { nodes: [], edges: [] },
    class: { nodes: [], edges: [] },
    sequence: { nodes: [], edges: [] },
    activity: { nodes: [], edges: [] },
    state: { nodes: [], edges: [] },
    erd: { nodes: [], edges: [] },
    component: { nodes: [], edges: [] },
    deployment: { nodes: [], edges: [] },
  });

  const STORAGE_KEY = 'uml-diagram-projects-v2';

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const savedData = localStorage.getItem(STORAGE_KEY);
      if (savedData) {
        try {
          const parsed = JSON.parse(savedData);
          if (parsed.projects && typeof parsed.projects === 'object') {
            // Bersihkan edge yatim dari penyimpanan lama agar tidak muncul garis nyasar.
            const cleaned = { ...parsed.projects } as Record<string, { nodes?: DiagramNode[]; edges?: DiagramEdge[] }>;
            for (const key of Object.keys(cleaned)) {
              const p = cleaned[key];
              if (!p) continue;
              const ns = fitTerminators(Array.isArray(p.nodes) ? p.nodes : []);
              cleaned[key] = { nodes: ns, edges: dropOrphanEdges(ns, Array.isArray(p.edges) ? p.edges : []) };
            }
            parsed.projects = cleaned;
            setProjects(parsed.projects);
          }
          if (!loadedPrefillRef.current && parsed.activeType) setDiagramType(parsed.activeType);
          if (parsed.zoomLevel) setZoomLevel(parsed.zoomLevel);
          const active = parsed.projects[parsed.activeType || 'flowchart'];
          if (!loadedPrefillRef.current && active) {
            setNodes(active.nodes || []);
            setEdges(active.edges || []);
          }
        } catch (e) {
          console.error('Failed to load projects:', e);
        }
      }
      setIsStorageHydrated(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isStorageHydrated) return;
    const timer = window.setTimeout(() => {
      setProjects(prev => ({ ...prev, [diagramType]: { nodes, edges } }));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [nodes, edges, diagramType, isStorageHydrated]);

  const handleSwitchDiagram = useCallback((newType: DiagramType) => {
    const target = projects[newType] || { nodes: [], edges: [] };
    const targetNodes = target.nodes || [];
    const targetEdges = dropOrphanEdges(targetNodes, target.edges || []);
    setProjects((prev) => ({ ...prev, [diagramType]: { nodes, edges } }));
    setHistory([]);
    setRedoStack([]);
    setParentId('');
    setNodes(targetNodes);
    setEdges(targetEdges);
    setDiagramType(newType);
    setSelectedNodeId(null);
    setAiWarnings([]);
    setAiError('');
    setAiProblems([]);
    setDiagramMeta((prev) => ({ ...prev, title: undefined, lanes: Array.from(new Set(targetNodes.map((node) => node.lane).filter(Boolean))) as string[], laneWidth: undefined }));
  }, [diagramType, edges, nodes, projects]);
  switchDiagramRef.current = handleSwitchDiagram;

  const handleApproveToReport = useCallback(() => {
    if (!diagramMeta.reportDiagramId) {
      showToast('Diagram ini belum tersambung ke penyusun laporan.');
      return;
    }
    if (!nodes.length || (!edges.length && !isStructuralType(diagramType))) {
      showToast('Buat diagram terlebih dahulu sebelum disetujui.');
      return;
    }

    const approvalValidation = validateDiagramData(
      nodes,
      edges,
      diagramType,
    );
    if (!approvalValidation.ok) {
      showToast(approvalValidation.errors[0] || 'Diagram belum lolos pemeriksaan kualitas.');
      return;
    }
    const overlapWarning = approvalValidation.warnings.find((warning) => warning.includes('bertumpuk'));
    if (overlapWarning) {
      showToast('Masih ada elemen bertumpuk. Klik Rapikan Diagram sebelum menyetujui.');
      return;
    }

    // Diagram berasal dari sesi penyusun laporan (server) → simpan langsung ke sesi.
    if (diagramMeta.reportSessionId) {
      const sessionId = diagramMeta.reportSessionId;
      const lanes = diagramMeta.lanes.length
        ? diagramMeta.lanes
        : (Array.from(new Set(nodes.map((node) => node.lane).filter(Boolean))) as string[]);
      setIsApprovingToReport(true);
      // Simpan lebar lane eksplisit agar render laporan tidak perlu menebak lagi.
      const laneWidth = lanes.length ? resolveLaneWidth(nodes, lanes, diagramMeta.laneWidth) : undefined;
      void (async () => {
        try {
          const res = await authenticatedFetch(`/api/laporan/sessions/${encodeURIComponent(sessionId)}/diagrams`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              diagramId: diagramMeta.reportDiagramId,
              diagramType,
              title: diagramMeta.title,
              nodes,
              edges,
              lanes,
              laneWidth,
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data?.success) {
            showToast(data?.error || 'Gagal menyimpan diagram ke laporan.');
            return;
          }
          showToast(
            data.placedInSection && data.placedInSection !== '(placeholder sudah ada)'
              ? `Diagram masuk ke laporan (bab "${data.placedInSection}"). Kembali ke dashboard untuk lihat hasilnya.`
              : 'Diagram disetujui dan tersimpan ke laporan. Kembali ke dashboard untuk lihat hasilnya.',
          );
        } catch {
          showToast('Gagal terhubung ke server. Coba lagi.');
        } finally {
          setIsApprovingToReport(false);
        }
      })();
      return;
    }

    const studioProjectId = diagramMeta.reportContext?.studioProjectId;
    if (studioProjectId) {
      try {
        const workspace = loadStudioWorkspace(window.localStorage);
        const studioProject = workspace.projects.find((project) => project.id === studioProjectId);
        if (!studioProject) {
          showToast('Proyek Studio tidak ditemukan di perangkat ini.');
          return;
        }
        const artifact = studioProject.artifacts.find((item) => item.id === diagramMeta.reportDiagramId);
        if (!artifact) {
          showToast('Bagian Studio untuk diagram ini tidak ditemukan.');
          return;
        }
        const withPayload = {
          ...studioProject,
          artifacts: studioProject.artifacts.map((item) => item.id === artifact.id
            ? {
                ...item,
                payload: {
                  nodes,
                  edges,
                  meta: {
                    ...diagramMeta,
                    title: diagramMeta.title || item.title,
                    lanes: diagramMeta.lanes.length ? diagramMeta.lanes : Array.from(new Set(nodes.map((node) => node.lane).filter(Boolean))),
                    diagramType,
                  },
                },
              }
            : item),
        };
        const approved = advanceArtifact(withPayload, artifact.id, 'approve');
        const nextWorkspace = {
          ...workspace,
          projects: workspace.projects.map((project) => project.id === approved.id ? approved : project),
        };
        saveStudioWorkspace(window.localStorage, nextWorkspace);
        showToast('Diagram disetujui dan tersimpan ke Studio.');
        return;
      } catch (error) {
        showToast(getErrorMessage(error, 'Diagram belum memenuhi syarat Studio.'));
        return;
      }
    }

    const reportKey = 'report_builder_project_v1';
    const saved = localStorage.getItem(reportKey);
    if (!saved) {
      showToast('Data laporan belum ditemukan.');
      return;
    }

    try {
      const parsedProject: unknown = JSON.parse(saved);
      if (!isRecord(parsedProject)) throw new Error('Format project laporan tidak valid.');
      const reportDiagrams = Array.isArray(parsedProject.diagrams)
        ? parsedProject.diagrams.filter(isLegacyReportDiagram)
        : [];
      const updatedProject = {
        ...parsedProject,
        diagrams: reportDiagrams.map((diagram) => {
          if (diagram.id !== diagramMeta.reportDiagramId) return diagram;
          return {
            ...diagram,
            status: 'approved',
            approvedAt: new Date().toISOString(),
            caption: diagram.caption || diagram.title,
            diagramData: {
              nodes,
              edges,
              meta: {
                ...diagramMeta,
                title: diagramMeta.title || diagram.title,
                lanes: diagramMeta.lanes.length ? diagramMeta.lanes : Array.from(new Set(nodes.map((node) => node.lane).filter(Boolean))),
                diagramType,
              },
            },
          };
        }),
      };
      localStorage.setItem(reportKey, JSON.stringify(updatedProject));
      showToast('Diagram disetujui dan masuk ke penyusun laporan.');
    } catch (error) {
      console.error('Failed to approve diagram to report:', error);
      showToast('Gagal menyimpan diagram ke laporan.');
    }
  }, [diagramMeta, diagramType, edges, nodes, showToast]);

  useEffect(() => {
    if (!isStorageHydrated) return;
    const timer = setTimeout(() => {
      const data = JSON.stringify({ projects, activeType: diagramType, zoomLevel });
      localStorage.setItem(STORAGE_KEY, data);
    }, 1000);
    return () => clearTimeout(timer);
  }, [projects, diagramType, zoomLevel, isStorageHydrated]);

  const handleSaveProject = useCallback(() => {
    const currentProjects = { ...projects, [diagramType]: { nodes, edges } };
    const dataObj = { projects: currentProjects, activeType: diagramType, zoomLevel };
    const dataStr = JSON.stringify(dataObj);
    
    // Save internally
    localStorage.setItem(STORAGE_KEY, dataStr);
    
    // Trigger native file download
    const blob = new Blob([JSON.stringify(dataObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `uml-flow-${diagramType}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast('Proyek berhasil disimpan ke perangkat.');
  }, [projects, diagramType, zoomLevel, showToast, nodes, edges]);


  const handleClearProject = useCallback(() => {
    if (confirm(`Kosongkan seluruh diagram ${diagramType.toUpperCase()}? Tindakan ini masih bisa dibatalkan dengan Undo.`)) {
      saveToHistory();
      setNodes([]);
      setEdges([]);
      setParentId('');
      setProjects(prev => ({ ...prev, [diagramType]: { nodes: [], edges: [] } }));
    }
  }, [diagramType, saveToHistory]);


  const handleUpdateNode = useCallback((id: string, newText: string) => {
    const lines = wrapText(newText, 20);

    setNodes(prev => prev.map(n => {
      if (n.id !== id) return n;
      // Terminator: wrap pendek + oval mengikuti label (pusat oval dipertahankan).
      if (n.type === 'start' || n.type === 'end') {
        const tLines = wrapTerminatorText(newText);
        const size = nodeSizeFor(n.type, newText);
        return {
          ...n,
          text: newText,
          lines: tLines,
          x: n.x + (n.width - size.width) / 2,
          y: n.y + (n.height - size.height) / 2,
          ...size,
        };
      }
      // Lifeline: hanya lebar kepala yang berubah; tinggi (panjang garis hidup) dipertahankan.
      if (n.type === 'lifeline') {
        const width = lifelineWidth(newText, Math.max(n.width, sequenceGap(prev.filter((item) => item.type === 'lifeline').length) - 12));
        return { ...n, text: newText, lines, x: n.x + (n.width - width) / 2, width };
      }
      if (isSequenceNode(n) || isStructuralNode(n)) return { ...n, text: newText, lines };
      return { ...n, text: newText, lines, ...nodeSizeFor(n.type, newText) };
    }));
  }, [wrapText]);

  const handleDeleteNode = useCallback((id: string) => {
    saveToHistory();
    const incomingEdges = edges.filter(e => e.toId === id);
    const outgoingEdges = edges.filter(e => e.fromId === id);
    const newEdges: DiagramEdge[] = [];
    if (diagramType === 'flowchart' || diagramType === 'activity') incomingEdges.forEach(incoming => {
      outgoingEdges.forEach(outgoing => {
        const alreadyExists = edges.some(e => e.fromId === incoming.fromId && e.toId === outgoing.toId);
        if (!alreadyExists) {
          newEdges.push({
            id: `edge-reconnect-${Date.now()}-${Math.random()}`,
            fromId: incoming.fromId,
            toId: outgoing.toId,
            label: outgoing.label || incoming.label
          });
        }
      });
    });
    const removed = new Set([id]);
    for (let i = 0; i < nodes.length; i += 1) {
      nodes.forEach((node) => {
        if (node.parentId && removed.has(node.parentId)) removed.add(node.id);
      });
    }
    setNodes(prev => prev.filter(n => !removed.has(n.id) && !n.attachTo?.some((key) => removed.has(key))));
    setEdges(prev => [...prev.filter(e => !removed.has(e.fromId) && !removed.has(e.toId)), ...newEdges]);
    setSelectedNodeId(null);
  }, [saveToHistory, edges, diagramType, nodes]);

  const handleUndo = useCallback(() => {
    if (history.length === 0) return;
    const lastHistory = history[history.length - 1];
    setRedoStack(prev => [...prev, { nodes: [...nodes], edges: [...edges] }]);
    setNodes(lastHistory.nodes);
    setEdges(lastHistory.edges);
    setHistory((prev) => prev.slice(0, -1));
  }, [history, nodes, edges]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextRedo = redoStack[redoStack.length - 1];
    setHistory(prev => [...prev, { nodes: [...nodes], edges: [...edges] }]);
    setNodes(nextRedo.nodes);
    setEdges(nextRedo.edges);
    setRedoStack(prev => prev.slice(0, -1));
  }, [redoStack, nodes, edges]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isAiModalOpen && !isGeneratingAI && !isAnalyzingImage) {
          setIsAiModalOpen(false);
        }
        setSelectedNodeId(null);
        setConnectMode(false);
        setConnectFromId(null);
        return;
      }
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeId) handleDeleteNode(selectedNodeId);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo(); else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedNodeId, handleUndo, handleRedo, handleDeleteNode, isAiModalOpen, isAnalyzingImage, isGeneratingAI]);

  const adjustZoom = useCallback((delta: number) => {
    setZoomLevel(prev => Math.min(200, Math.max(25, prev + delta)));
  }, []);

  const handleDownload = useCallback(() => {
    const svg = document.getElementById('diagram-svg');
    if (!svg || nodes.length === 0) {
      showToast('Belum ada elemen untuk diekspor.');
      return;
    }
    const padding = 40;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    nodes.forEach(node => {
      minX = Math.min(minX, node.x); minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + node.width); maxY = Math.max(maxY, node.y + node.height);
    });
    minX -= padding; minY -= padding; maxX += padding; maxY += padding;
    let width = maxX - minX;
    const height = maxY - minY;

    // Enforce minimum width so that narrow top-down diagrams are aesthetically centered
    const MIN_WIDTH = 800;
    if (width < MIN_WIDTH) {
      const extra = (MIN_WIDTH - width) / 2;
      minX -= extra;
      width = MIN_WIDTH;
    }

    const serializer = new XMLSerializer();
    let source = serializer.serializeToString(svg);
    const styleBlock = `<style>.diagram-svg{background:white;font-family:'Inter',sans-serif;}.node-shape{fill:white;stroke:#1e293b;stroke-width:1.5px;}.node-text{font-size:13px;font-weight:500;fill:#1e293b;}.connector-line{stroke:#334155;stroke-width:2.4px;fill:none;}rect[fill="url(#grid)"]{display:none;}</style>`;
    source = source.replace('>', `>${styleBlock}`);
    source = source.replace(/viewBox="[^"]+"/, `viewBox="${minX} ${minY} ${width} ${height}"`);
    source = source.replace(/width="[^"]+"/, `width="${width}"`);
    source = source.replace(/height="[^"]+"/, `height="${height}"`);
    if (!source.match(/^<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)) {
      source = source.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    const svgUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source);
    
    const downloadImage = new Image();
    downloadImage.onload = () => {
      const scale = 2;
      const MAX_PART_HEIGHT = 2000; // Slice image if taller than 2000px CSS space
      const numParts = Math.ceil(height / MAX_PART_HEIGHT);

      for (let i = 0; i < numParts; i++) {
        const partHeight = Math.min(MAX_PART_HEIGHT, height - i * MAX_PART_HEIGHT);
        const canvas = document.createElement("canvas");
        
        canvas.width = width * scale; 
        canvas.height = partHeight * scale;
        
        const context = canvas.getContext("2d");
        if (context) {
          context.fillStyle = "white";
          context.fillRect(0, 0, canvas.width, canvas.height);
          
          context.drawImage(
            downloadImage, 
            0, 
            -(i * MAX_PART_HEIGHT * scale), 
            width * scale, 
            height * scale
          );
          
          const pngUrl = canvas.toDataURL("image/png");
          const downloadLink = document.createElement("a");
          downloadLink.href = pngUrl;
          const partSuffix = numParts > 1 ? `-part${i + 1}` : '';
          downloadLink.download = `diagram-${diagramType}-${new Date().toISOString().slice(0, 10)}${partSuffix}.png`;
          document.body.appendChild(downloadLink);
          downloadLink.click();
          document.body.removeChild(downloadLink);
        }
      }
      if (numParts > 1) {
        showToast(`Diagram panjang disimpan otomatis menjadi ${numParts} bagian gambar.`);
      } else {
        showToast('Diagram berhasil diekspor sebagai PNG.');
      }
    };
    downloadImage.onerror = () => {
      showToast('Ekspor PNG gagal. Coba rapikan diagram lalu ulangi.');
    };

    downloadImage.src = svgUrl;
  }, [nodes, diagramType, showToast]);



  const handleAddStep = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    if (!newNodeText.trim()) return;
    saveToHistory();

    const newNodeId = `node-${Date.now()}`;
    const actualParentId = parentId || (nodes.length > 0 ? nodes[nodes.length - 1].id : '');
    const parentNode = nodes.find(n => n.id === actualParentId);

    const CHARS_PER_LINE = diagramType === 'usecase' || diagramType === 'sequence' ? 18 : 20;

    const lines = newNodeType === 'start' || newNodeType === 'end'
      ? wrapTerminatorText(newNodeText)
      : wrapText(newNodeText, CHARS_PER_LINE);
    // Ukuran dari font target (theme) → label tetap terbaca setelah diekspor ke Word.
    let { width: finalWidth, height: nodeHeight } = nodeSizeFor(newNodeType, newNodeText);
    if (newNodeType === 'lifeline') {
      finalWidth = lifelineWidth(newNodeText, sequenceGap(nodes.filter((n) => n.type === 'lifeline').length + 1) - 12);
      nodeHeight = 520;
    }


    const newNode: DiagramNode = {
      id: newNodeId, type: newNodeType, text: newNodeText, lines,
      x: 500, y: 100, width: finalWidth, height: nodeHeight,
      side: diagramType === 'usecase' ? nodeSide : undefined,
      pinned: diagramType === 'sequence' ? true : undefined
    };

    const newNodes = [...nodes, newNode];
    const newEdges = [...edges];

    if (diagramType === 'usecase') {
      if (newNodeType === 'usecase') {
        // Use case harus punya aktor: pakai pilihan user, jika kosong sambungkan ke aktor pertama.
        const actorIds = selectedActorIds.length > 0
          ? selectedActorIds
          : nodes.filter((n) => n.type === 'actor').slice(0, 1).map((n) => n.id);
        actorIds.forEach(actorId => {
          newEdges.push({ id: `edge-${Date.now()}-${actorId}`, fromId: actorId, toId: newNodeId, dashed: isDashed });
        });
        if (!actorIds.length) showToast('Tambahkan aktor dulu, lalu hubungkan ke use case ini.');
        setSelectedActorIds([]);
      }
    } else if (parentNode && (diagramType === 'flowchart' || diagramType === 'activity')) {
      let edgeDirection: 'right' | 'left' | 'bottom' | 'straight' | undefined;
      if (parentNode.type === 'decision') {
        if (branchType === 'yes') edgeDirection = 'right';
        else if (branchType === 'no') edgeDirection = 'left';
        else edgeDirection = 'bottom';
      }
      newEdges.push({
        id: `edge-${Date.now()}`,
        fromId: parentNode.id,
        toId: newNode.id,
        label: ((diagramType === 'flowchart' || diagramType === 'activity') && branchType !== 'main') ? (branchType === 'yes' ? 'Ya' : 'Tidak') : undefined,
        direction: edgeDirection,
        dashed: false
      });
      if ((diagramType === 'flowchart' || diagramType === 'activity') && parentNode.type === 'decision') {
        const pIdx = newNodes.findIndex(n => n.id === parentNode.id);
        if (pIdx !== -1) {
          if (branchType === 'yes') newNodes[pIdx] = { ...newNodes[pIdx], yes: newNode.id };
          if (branchType === 'no') newNodes[pIdx] = { ...newNodes[pIdx], no: newNode.id };
        }
      }
    }

    setNodes(newNodes);
    setEdges(newEdges);
    setNewNodeText('');
    setParentId(newNodeId);
    setBranchType('main');
  }, [saveToHistory, parentId, nodes, diagramType, branchType, isDashed, newNodeText, newNodeType, nodeSide, selectedActorIds, wrapText, edges, showToast]);

  const propertiesPanelContent = selectedNodeId ? (
    <>
      <h3 style={{ fontSize: '0.875rem', fontWeight: 700, color: '#1e293b', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#4f46e5' }} />
        Properti Elemen
      </h3>
      
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-start', marginBottom: '1rem' }}>
        <div className={styles.inputGroup} style={{ flex: 1, minWidth: '200px', marginBottom: 0 }}>
          <label htmlFor="selected-node-label">Label Elemen</label>
          <input
            id="selected-node-label"
            type="text"
            value={nodes.find(n => n.id === selectedNodeId)?.text || ''}
            onFocus={saveToHistory}
            onChange={(e) => handleUpdateNode(selectedNodeId, e.target.value)}
            style={{ width: '100%', height: '36px' }}
          />
        </div>

        <div className={styles.inputGroup} style={{ marginBottom: 0 }}>
          <label>Geser Posisi</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 36px)', gap: '4px', justifyContent: 'flex-start' }}>
            <div />
            <button className={styles.umlBtn} style={{ padding: '0', height: '36px', justifyContent: 'center', fontSize: '1rem' }} onClick={() => handleNudge(selectedNodeId, 0, -10)} title="Up">▲</button>
            <div />
            <button className={styles.umlBtn} style={{ padding: '0', height: '36px', justifyContent: 'center', fontSize: '1rem' }} onClick={() => handleNudge(selectedNodeId, -10, 0)} title="Left">◀</button>
            <button className={styles.umlBtn} style={{ padding: '0', height: '36px', justifyContent: 'center', fontSize: '1rem' }} onClick={() => handleNudge(selectedNodeId, 0, 10)} title="Down">▼</button>
            <button className={styles.umlBtn} style={{ padding: '0', height: '36px', justifyContent: 'center', fontSize: '1rem' }} onClick={() => handleNudge(selectedNodeId, 10, 0)} title="Right">▶</button>
          </div>
        </div>
      </div>


      <div style={{ marginTop: '1rem', display: 'flex', gap: '8px' }}>
        <button className={`${styles.umlBtn} ${styles.danger}`} style={{ flex: 1 }} onClick={() => handleDeleteNode(selectedNodeId)}>Hapus elemen terpilih</button>
      </div>

      {nodes.find(n => n.id === selectedNodeId)?.type === 'decision' && (
        <div style={{ background: '#f8fafc', padding: '10px', borderRadius: '8px', marginTop: '1rem', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748b', marginBottom: '8px', textTransform: 'uppercase' }}>Tujuan Cabang</div>
          
          <div style={{ marginBottom: '8px' }}>
            <label style={{ fontSize: '0.65rem', color: '#16a34a' }}>YES Branch</label>
            <div style={{ display: 'flex', gap: '4px', marginTop: '4px', flexDirection: 'column' }}>
              <select
                value={edges.find(ed => ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'yes'))?.toId || ''}
                onChange={(e) => {
                  const targetId = e.target.value;
                  const currentDir = edges.find(ed => ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'yes'))?.direction || 'right';
                  saveToHistory();
                  setNodes(prev => prev.map(n => n.id === selectedNodeId ? { ...n, yes: targetId || undefined } : n));
                  setEdges(prev => {
                    const existing = prev.find(ed => ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'yes'));
                    if (existing) return prev.map(ed => (ed.id === existing.id ? { ...ed, toId: targetId } : ed));
                    if (!targetId) return prev;
                     return [...prev, { id: `edge-${Date.now()}`, fromId: selectedNodeId, toId: targetId, label: 'Ya', direction: currentDir }];
                  });
                }}
                style={{ flex: 2, fontSize: '0.75rem', height: '30px' }}
              >
                <option value="">(none)</option>
                {nodes.map((n, i) => n.id !== selectedNodeId ? <option key={n.id} value={n.id}>[{i + 1}] {n.text}</option> : null)}
              </select>
              <select
                 value={edges.find(ed => ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'yes'))?.direction || 'right'}
                onChange={(e) => {
                  const dir = e.target.value as 'left' | 'right' | 'bottom';
                  saveToHistory();
                   setEdges(prev => prev.map(ed => (ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'yes')) ? { ...ed, direction: dir } : ed));
                }}
                style={{ flex: 1, fontSize: '0.75rem', height: '30px' }}
              >
                <option value="right">Right</option>
                <option value="left">Left</option>
                <option value="bottom">Default</option>
              </select>
            </div>
          </div>
          
          <div>
            <label style={{ fontSize: '0.65rem', color: '#dc2626' }}>NO Branch</label>
            <div style={{ display: 'flex', gap: '4px', marginTop: '4px', flexDirection: 'column' }}>
              <select
                value={edges.find(ed => ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'no'))?.toId || ''}
                onChange={(e) => {
                  const targetId = e.target.value;
                  const currentDir = edges.find(ed => ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'no'))?.direction || 'left';
                  saveToHistory();
                  setNodes(prev => prev.map(n => n.id === selectedNodeId ? { ...n, no: targetId || undefined } : n));
                  setEdges(prev => {
                    const existing = prev.find(ed => ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'no'));
                    if (existing) return prev.map(ed => (ed.id === existing.id ? { ...ed, toId: targetId } : ed));
                    if (!targetId) return prev;
                     return [...prev, { id: `edge-${Date.now()}`, fromId: selectedNodeId, toId: targetId, label: 'Tidak', direction: currentDir }];
                  });
                }}
                style={{ flex: 2, fontSize: '0.75rem', height: '30px' }}
              >
                <option value="">(none)</option>
                {nodes.map((n, i) => n.id !== selectedNodeId ? <option key={n.id} value={n.id}>[{i + 1}] {n.text}</option> : null)}
              </select>
              <select
                 value={edges.find(ed => ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'no'))?.direction || 'left'}
                onChange={(e) => {
                  const dir = e.target.value as 'left' | 'right' | 'bottom';
                  saveToHistory();
                   setEdges(prev => prev.map(ed => (ed.fromId === selectedNodeId && matchesDecisionLabel(ed.label, 'no')) ? { ...ed, direction: dir } : ed));
                }}
                style={{ flex: 1, fontSize: '0.75rem', height: '30px' }}
              >
                <option value="right">Right</option>
                <option value="left">Left</option>
                <option value="bottom">Default</option>
              </select>
            </div>
          </div>

        </div>
      )}
    </>
  ) : null;


  return (
    <div className={styles.umlPage}>


      <main className={`${styles.mainContainer} ${layoutMode === 'side-by-side' ? styles.sideBySide : ''}`}>

        <div className={styles.controlsCard} style={layoutMode === 'side-by-side' ? { width: `${sidebarWidth}px`, minWidth: '300px' } : {}}>
          <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: layoutMode === 'side-by-side' ? '1rem' : '0' }}>
            <div>
              <h1 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#1e293b', letterSpacing: '-0.025em', margin: 0 }}>Buat Diagram</h1>
              {layoutMode === 'side-by-side' && <p style={{ color: '#64748b', fontSize: '0.75rem', margin: 0, marginTop: '4px' }}>Buat flowchart, use case, dan activity diagram, lalu pakai di laporan.</p>}
            </div>
          </header>
          <p className={styles.mobileNote}>
            Di HP, diagram bisa dilihat, diedit ringan, dan diunduh. Untuk mengedit penuh, gunakan laptop atau tablet.{' '}
            <a href="#kanvas-diagram">Lihat kanvas</a>
          </p>



          {showOnboarding && (
            <div style={{ background: 'linear-gradient(to right, #eef2ff, #e0e7ff)', border: '1px solid #c7d2fe', borderRadius: '12px', padding: '12px 16px', fontSize: '0.85rem', color: '#3730a3', marginBottom: '1rem', display: 'flex', flexDirection: 'column', gap: '8px', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}><HelpCircle size={16} /> Cara Pakai:</strong>
                <button aria-label="Tutup petunjuk" onClick={() => { setShowOnboarding(false); localStorage.setItem('uml-onboarding-seen', '1'); }} style={{ background: 'white', border: '1px solid #c7d2fe', borderRadius: '50%', width: '36px', height: '36px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#6366f1' }}><X size={14} /></button>
              </div>
              <ul style={{ margin: 0, paddingLeft: '20px', lineHeight: 1.5 }}>
                <li>Pilih Flowchart, Use Case, Activity, atau Sequence.</li>
                <li>Ketik label elemen lalu klik <strong>Tambah Elemen</strong>, atau hubungkan elemen yang ada.</li>
                <li>Untuk hasil otomatis, buka <strong>Asisten AI</strong> dan pilih mode langsung atau tanya dulu.</li>
              </ul>
            </div>
          )}

          {connectMode && (
            <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '8px', padding: '8px 14px', fontSize: '0.8rem', color: '#92400e', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Zap size={16} /> <strong>Connect Mode</strong>: {connectFromId ? 'Click a target element.' : 'Click the source element.'}
            </div>
          )}

          {toast && (
            <div role="status" aria-live="polite" style={{ background: '#1e293b', color: 'white', borderRadius: '8px', padding: '8px 14px', fontSize: '0.8rem', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <CheckCircle2 size={16} /> {toast}
            </div>
          )}

          {/* Toolbar */}
          <div className={styles.toolbarRow}>
            <div className={styles.buttonGroup}>
              <button className={styles.umlBtn} onClick={handleUndo} disabled={history.length === 0}><IconUndo /> Undo</button>
              <button className={styles.umlBtn} onClick={handleRedo} disabled={redoStack.length === 0}><IconRedo /> Redo</button>
              <div className={styles.sep} style={{ width: '1px', height: '18px', background: '#e2e8f0', margin: '0 4px' }} />
              <button className={styles.umlBtn} onClick={() => adjustZoom(-10)}>-</button>
              <span style={{ fontSize: '0.8125rem', fontWeight: '700', minWidth: '35px', textAlign: 'center' }}>{zoomLevel}%</span>
              <button className={styles.umlBtn} onClick={() => adjustZoom(10)}>+</button>
              <button className={styles.umlBtn} onClick={() => setZoomLevel(100)} style={{ fontSize: '0.7rem', padding: '0.2rem 0.5rem' }}>Reset</button>
            </div>

            <div className={`${styles.buttonGroup} ${styles.actionGroup}`} style={{ marginTop: '0.5rem' }}>
              <button className={`${styles.umlBtn} ${styles.primary}`} onClick={handleSaveProject}><IconSave /> Simpan Proyek</button>
              <button className={styles.umlBtn} onClick={handleDownload}><IconDownload /> Ekspor PNG</button>
              <button className={styles.umlBtn} onClick={handleAutoLayout}><IconLayout /> Rapikan Diagram</button>
              <div className={styles.sep} style={{ width: '1px', height: '18px', background: '#e2e8f0', margin: '0 4px' }} />
              <button className={`${styles.umlBtn} ${styles.danger}`} onClick={handleClearProject}>Kosongkan</button>

              <div className={styles.sep} style={{ width: '1px', height: '18px', background: '#e2e8f0', margin: '0 4px' }} />
              <button
                className={styles.umlBtn}
                onClick={() => { setConnectMode(m => !m); setConnectFromId(null); }}
                style={{ background: connectMode ? '#fff7ed' : 'white', borderColor: connectMode ? '#ea580c' : '#e2e8f0', color: connectMode ? '#c2410c' : undefined, display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                {connectMode ? <><Square size={14} /> Selesai Hubungkan</> : <><Zap size={14} /> Hubungkan</>}
              </button>
              <div className={styles.sep} style={{ width: '1px', height: '18px', background: '#e2e8f0', margin: '0 4px' }} />
              <button
                className={`${styles.umlBtn} ${styles.hideOnMobile}`}
                onClick={() => setLayoutMode(layoutMode === 'top-bottom' ? 'side-by-side' : 'top-bottom')}
                style={{ background: layoutMode === 'side-by-side' ? '#f1f5f9' : 'white' }}
              >
                <IconLayout /> {layoutMode === 'side-by-side' ? 'Tampilan Atas' : 'Panel Samping'}
              </button>
            </div>
          </div>


          {/* Config Row */}
          <div className={styles.formRow}>
            <div className={styles.inputGroup}>
              <label htmlFor="diagram-type">Jenis Diagram</label>
              <select id="diagram-type" value={diagramType} onChange={(e) => handleSwitchDiagram(e.target.value as DiagramType)}>
                {DIAGRAM_TYPES.map((type) => <option key={type} value={type}>{type === 'erd' ? 'ERD' : `${type.charAt(0).toUpperCase()}${type.slice(1)} Diagram`}</option>)}
              </select>
            </div>

            <div className={styles.inputGroup}>
              <label htmlFor={(diagramType === 'flowchart' || diagramType === 'activity') ? 'diagram-parent' : undefined}>{(diagramType === 'flowchart' || diagramType === 'activity') ? 'Lanjutkan Dari' : diagramType === 'sequence' ? 'Partisipan' : isStructuralType(diagramType) ? 'Elemen Diagram' : 'Aktor Tujuan'}</label>
              {(diagramType === 'flowchart' || diagramType === 'activity') ? (
                <select id="diagram-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                  <option value="">(Last Symbol)</option>
                  {nodes.map((n, i) => <option key={n.id} value={n.id}>[{i + 1}] {n.text.substring(0, 30)}</option>)}
                </select>
              ) : isStructuralType(diagramType) ? <small>{nodes.length} elemen, {edges.length} relasi. Tambahkan simbol dan relasi lewat panel di bawah.</small> : diagramType === 'sequence' ? (
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', padding: '5px', border: '1px solid #e2e8f0', borderRadius: '4px', background: 'white', minHeight: '36px' }}>
                  {nodes.filter(n => n.type === 'lifeline').map((participant, i) => (
                    <span key={participant.id} style={{ padding: '4px 8px', borderRadius: '999px', background: '#f1f5f9', color: '#475569', fontSize: '0.7rem', fontWeight: 800 }}>[{i + 1}] {participant.text}</span>
                  ))}
                  {nodes.filter(n => n.type === 'lifeline').length === 0 && <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>Belum ada participant</span>}
                </div>
              ) : (
                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', padding: '5px', border: '1px solid #e2e8f0', borderRadius: '4px', background: 'white', minHeight: '36px' }}>
                  {nodes.filter(n => n.type === 'actor').map(actor => (
                    <button
                      key={actor.id}
                      className={`${styles.umlBtn} ${selectedActorIds.includes(actor.id) ? styles.primary : ''}`}
                      onClick={() => handleToggleActorSelection(actor.id)}
                      style={{ padding: '2px 8px', fontSize: '0.7rem', height: 'auto' }}
                    >
                      {actor.text}
                    </button>
                  ))}
                  {nodes.filter(n => n.type === 'actor').length === 0 && <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>Belum ada aktor</span>}
                </div>
              )}
            </div>

            <div className={styles.inputGroup} style={{ display: isStructuralType(diagramType) ? 'none' : undefined }}>
              <label htmlFor="node-type">Jenis Simbol</label>
              <select id="node-type" value={newNodeType} onChange={(e) => setNewNodeType(e.target.value as NodeType)}>
                {diagramType === 'flowchart' ? (
                  <>
                    <option value="process">Process (Box)</option>
                    <option value="decision">Decision (Diamond)</option>
                    <option value="start">Start (Oval)</option>
                    <option value="end">End (Oval)</option>
                  </>
                ) : diagramType === 'activity' ? (
                  <>
                    <option value="activity">Activity (Rounded)</option>
                    <option value="decision">Decision/Merge (Diamond)</option>
                    <option value="fork">Fork (Split)</option>
                    <option value="join">Join (Merge)</option>
                    <option value="start">Initial Node (Circle)</option>
                    <option value="end">Final Node (Circle)</option>
                  </>
                ) : diagramType === 'sequence' ? (
                  <>
                    <option value="lifeline">Participant / Lifeline</option>
                  </>
                ) : (
                  <>
                    <option value="actor">Actor (Figure)</option>
                    <option value="usecase">Use Case (Oval)</option>
                  </>
                )}
              </select>
            </div>


            {diagramType === 'usecase' && (
              <div className={styles.inputGroup}>
                <label htmlFor="actor-side">Posisi / Gaya</label>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <select id="actor-side" value={nodeSide} onChange={(e) => setNodeSide(e.target.value as 'left' | 'right' | 'center')} style={{ flex: 1 }}>
                    <option value="left">Left Side</option>
                    <option value="right">Right Side</option>
                  </select>
                  <button className={styles.umlBtn} onClick={() => setIsDashed(!isDashed)} style={{ background: isDashed ? '#f1f5f9' : 'white', borderColor: isDashed ? '#4f46e5' : '#e2e8f0' }}>
                    {isDashed ? 'Solid' : 'Dashed'}
                  </button>
                </div>
              </div>
            )}

            {diagramType === 'sequence' && <SequenceControls nodes={nodes} edges={edges} onError={showToast} onChange={(nextNodes, nextEdges) => { saveToHistory(); setNodes(nextNodes); setEdges(nextEdges); }} />}
            {isStructuralType(diagramType) && <StructureControls diagramType={diagramType} nodes={nodes} edges={edges} onError={showToast} onChange={(nextNodes, nextEdges) => { saveToHistory(); setNodes(nextNodes); setEdges(nextEdges); }} />}
            <div className={styles.inputGroup} style={{ flex: 2, minWidth: '300px', maxWidth: '600px', display: diagramType === 'sequence' || isStructuralType(diagramType) ? 'none' : undefined }}>
              <label htmlFor="new-node-label">Label Elemen</label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>

                <input
                  id="new-node-label"
                  type="text"
                  value={newNodeText}
                  onChange={(e) => setNewNodeText(e.target.value.slice(0, 80))}
                  placeholder="Tulis label elemen (maks. 80 karakter)"
                  maxLength={80}
                  style={{ flex: 1, minWidth: '200px' }}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddStep(e)}
                />
                <button className={`${styles.umlBtn} ${styles.primary}`} onClick={handleAddStep} style={{ padding: '0 1.25rem', whiteSpace: 'nowrap' }}>Tambah Elemen</button>

              </div>
            </div>
          </div>


          {/* Properties Panel (Integrated into Sidebar) */}
          {layoutMode === 'side-by-side' && propertiesPanelContent && (
            <div className={styles.desktopOnly} style={{ marginTop: '2rem', paddingTop: '1.5rem', borderTop: '2px solid #f1f5f9' }}>
               {propertiesPanelContent}
            </div>
          )}



          {layoutMode === 'side-by-side' && (
            <footer style={{ marginTop: 'auto', padding: '1rem 0', color: '#94a3b8', fontSize: '0.75rem', borderTop: '1px solid #f1f5f9' }}>
              UML Flow Studio • Editor Diagram Terpandu
            </footer>
          )}
        </div>


        {layoutMode === 'side-by-side' && (
          <div className={styles.resizer} onMouseDown={startResizing} />
        )}

        <div 
          id="kanvas-diagram" className={styles.canvasContainer} 
          onClick={(e) => {
            if (e.target === e.currentTarget || (e.target as Element).id === 'diagram-svg') {
              setSelectedNodeId(null);
            }
          }}
        >

          <DiagramCanvas
            nodes={nodes}
            edges={edges}
            lanes={diagramMeta.lanes}
            laneWidth={diagramMeta.laneWidth}
            onNodeClick={handleNodeClick}
            onNodeDragStart={handleNodeDragStart}
            onNodeDrag={handleNodeDrag}
            onNodeResizeStart={handleNodeResizeStart}
            onNodeResize={handleNodeResize}
            connectMode={connectMode}

            connectFromId={connectFromId}
            selectedNodeId={selectedNodeId}
            zoomLevel={zoomLevel}
            onZoomChange={adjustZoom}
          />

        </div>


        {propertiesPanelContent && (
          <div className={`${styles.controlsCard} ${layoutMode === 'side-by-side' ? styles.mobileOnly : ''}`} style={{ marginTop: '1rem', width: '100%', maxWidth: '1000px', margin: '1rem auto 0 auto' }}>
            {propertiesPanelContent}
          </div>
        )}

        {layoutMode === 'top-bottom' && (

          <footer style={{ marginTop: '2rem', padding: '1rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.75rem', borderTop: '1px solid #e2e8f0' }}>
            UML Flow Studio • Diagram Terstruktur dan Terverifikasi
          </footer>
        )}

      </main>

      {/* AI Floating Button */}
        <div className={styles.aiFab} style={isAiModalOpen ? { display: 'none' } : undefined}>
        {diagramMeta.reportDiagramId && (
          <button
            onClick={handleApproveToReport}
            disabled={nodes.length === 0 || edges.length === 0 || isApprovingToReport}
            style={{
              height: '44px',
              borderRadius: '999px',
              border: '1px solid #bbf7d0',
              background: nodes.length && edges.length ? '#16a34a' : '#94a3b8',
              color: 'white',
              padding: '0 16px',
              fontSize: '0.82rem',
              fontWeight: 800,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: nodes.length && edges.length ? 'pointer' : 'not-allowed',
              boxShadow: '0 4px 14px rgba(22, 163, 74, 0.24)'
            }}
            title="Setujui diagram dan masukkan ke Laporan Builder"
          >
            <CheckCircle2 size={18} /> {isApprovingToReport ? 'Menyimpan…' : 'Setujui ke Laporan'}
          </button>
        )}
        <div className={styles.aiHint} style={{ animation: 'bounce 2s infinite' }}>
          Susun otomatis dengan AI
        </div>
        <button
          aria-label="Susun otomatis dengan AI"
          className={styles.aiButton}
          onClick={() => {
            setAiClarification('');
            setAiStatusText('');
            setIsAiModalOpen(true);
          }}
          style={{
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #4f46e5, #7c3aed)',
            color: 'white',
            border: 'none',
            boxShadow: '0 4px 14px rgba(79, 70, 229, 0.4)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            cursor: 'pointer',
            transition: 'transform 0.2s, box-shadow 0.2s',
          }}
          onMouseEnter={(e) => { e.currentTarget.style.transform = 'scale(1.05)'; e.currentTarget.style.boxShadow = '0 6px 20px rgba(79, 70, 229, 0.5)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; e.currentTarget.style.boxShadow = '0 4px 14px rgba(79, 70, 229, 0.4)'; }}
          title="Bikin Diagram Otomatis dengan AI"
        >
          <BrainCircuit size={32} />
        </button>
      </div>

      {/* Progres AI saat modal sudah ditutup (diagram parsial sedang digambar live) */}
      {isGeneratingAI && !isAiModalOpen && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1100,
            background: 'rgba(15, 23, 42, 0.92)',
            color: '#e2e8f0',
            padding: '10px 16px',
            borderRadius: 12,
            boxShadow: '0 10px 30px rgba(15, 23, 42, 0.35)',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            maxWidth: 'min(640px, calc(100vw - 32px))',
            fontSize: '0.8rem',
            fontWeight: 600,
          }}
        >
          <Loader2 size={16} className="animate-spin" style={{ flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{aiStatusText || 'AI sedang menyusun diagram…'}</span>
          <span style={{ whiteSpace: 'nowrap', color: '#a5b4fc', fontVariantNumeric: 'tabular-nums' }}>
            {aiPartialCount ? `${aiPartialCount} elemen · ` : ''}{aiElapsed}s
          </span>
        </div>
      )}

      {/* AI Modal */}
      {isAiModalOpen && (
        <div
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isGeneratingAI && !isAnalyzingImage) setIsAiModalOpen(false);
          }}
          style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(15, 23, 42, 0.6)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 200,
          padding: '1rem'
        }}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="uml-ai-dialog-title"
            style={{
            background: 'white',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '500px',
            maxHeight: 'calc(100dvh - 2rem)',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column'
          }}>
            <div style={{
              background: 'linear-gradient(145deg, #f8fafc, #f1f5f9)',
              padding: '1rem 1.5rem',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexShrink: 0
            }}>
              <h3 id="uml-ai-dialog-title" style={{ fontSize: '1rem', fontWeight: 700, color: '#4f46e5', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <BrainCircuit size={18} />
                AI UML Assistant
              </h3>
              <button 
                type="button"
                aria-label="Tutup asisten AI"
                onClick={() => setIsAiModalOpen(false)}
                disabled={isGeneratingAI || isAnalyzingImage}
                style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', padding: '10px', margin: '-8px -10px -8px 0', display: 'flex' }}
              >
                <X size={20} />
              </button>
            </div>
            
            <div style={{ padding: '1.5rem', overflowY: 'auto', flex: 1, minHeight: 0 }}>
              <p style={{ fontSize: '0.85rem', color: '#475569', marginBottom: '1rem', lineHeight: 1.5 }}>
                Tulis kebutuhan diagram kamu. Bisa langsung generate, atau pakai mode tanya dulu kalau konteks masih abu-abu.
              </p>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setAiMode('direct');
                    setAiClarificationQuestions([]);
                    setAiClarificationAnswers([]);
                    setAiWarnings([]);
                  }}
                  style={{
                    border: '1px solid ' + (aiMode === 'direct' ? '#4f46e5' : '#cbd5e1'),
                    background: aiMode === 'direct' ? '#eef2ff' : 'white',
                    color: '#1e293b',
                    borderRadius: '999px',
                    padding: '8px 12px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Langsung Generate
                </button>
                <button
                  type="button"
                  onClick={() => setAiMode('clarify')}
                  style={{
                    border: '1px solid ' + (aiMode === 'clarify' ? '#4f46e5' : '#cbd5e1'),
                    background: aiMode === 'clarify' ? '#eef2ff' : 'white',
                    color: '#1e293b',
                    borderRadius: '999px',
                    padding: '8px 12px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Tanya Dulu
                </button>
                <button
                  type="button"
                  onClick={resetAiSession}
                  style={{
                    border: '1px solid #e2e8f0',
                    background: 'white',
                    color: '#475569',
                    borderRadius: '999px',
                    padding: '8px 12px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Reset sesi
                </button>
              </div>

              {(isGeneratingAI || isAnalyzingImage || aiStatusText) && (
                <div role="status" aria-live="polite" style={{ marginBottom: '1rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '0.76rem', color: '#475569', marginBottom: '6px', fontWeight: 700 }}>
                    <span>{aiStatusText || (isAnalyzingImage ? 'AI sedang membaca gambar referensi...' : 'AI sedang menyusun diagram...')}</span>
                    <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{isGeneratingAI ? `${aiPartialCount ? `${aiPartialCount} elemen · ` : ''}${aiElapsed}s` : isAnalyzingImage ? 'Memproses' : 'Siap'}</span>
                  </div>
                  <div style={{ height: '6px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: '68%', background: 'linear-gradient(90deg, #4f46e5, #7c3aed)', animation: 'pulse 1.4s ease-in-out infinite' }} />
                  </div>
                </div>
              )}

              {aiError && (
                <div role="alert" style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#b91c1c',
                  borderRadius: '10px',
                  padding: '12px',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  lineHeight: 1.5,
                  marginBottom: '1rem'
                }}>
                  {aiError}
                  {aiProblems.length > 0 && (
                    <ul style={{ margin: '8px 0 0', paddingLeft: '18px', fontWeight: 500 }}>
                      {aiProblems.map((problem) => <li key={problem}>{problem}</li>)}
                    </ul>
                  )}
                </div>
              )}

              {aiClarification && (
                <div style={{
                  background: '#fff7ed',
                  border: '1px solid #fed7aa',
                  color: '#9a3412',
                  borderRadius: '10px',
                  padding: '12px',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  lineHeight: 1.5,
                  marginBottom: '1rem'
                }}>
                  {aiClarification}
                </div>
              )}

              {aiWarnings.length > 0 && (
                <div style={{
                  background: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  color: '#1d4ed8',
                  borderRadius: '10px',
                  padding: '12px',
                  fontSize: '0.82rem',
                  lineHeight: 1.5,
                  marginBottom: '1rem'
                }}>
                  <strong style={{ display: 'block', marginBottom: '6px' }}>Catatan sistem</strong>
                  <ul style={{ margin: 0, paddingLeft: '18px' }}>
                    {aiWarnings.slice(0, 3).map((warning) => <li key={warning}>{warning}</li>)}
                  </ul>
                </div>
              )}

              {aiClarificationQuestions.length > 0 && (
                <div style={{ marginBottom: '1rem', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
                  <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#334155', marginBottom: '10px' }}>Pertanyaan AI</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {aiClarificationQuestions.map((question, index) => (
                      <label key={`${index}-${question}`} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0f172a' }}>{index + 1}. {question}</span>
                        <textarea
                          value={aiClarificationAnswers[index] || ''}
                          onChange={(e) => {
                            const next = [...aiClarificationAnswers];
                            next[index] = e.target.value;
                            setAiClarificationAnswers(next);
                          }}
                          placeholder="Jawab singkat dan jelas..."
                          rows={2}
                          style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1', resize: 'vertical', boxSizing: 'border-box' }}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ marginBottom: '1rem', border: '1px dashed #cbd5e1', borderRadius: '10px', padding: '12px', background: '#f8fafc' }}>
                <label htmlFor="uml-reference-image" style={{ fontSize: '0.82rem', fontWeight: 700, color: '#334155', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Upload size={16} /> Upload diagram referensi
                </label>
                <div style={{ fontSize: '0.78rem', color: '#64748b', lineHeight: 1.5, marginBottom: '10px' }}>
                  Upload screenshot activity, flowchart, use case, atau sequence yang sudah ada (PNG, JPEG, atau WebP, maksimal 5 MB). AI akan baca struktur, deteksi bagian yang kurang rapi, lalu bangun ulang versi KeluhKampus.
                </div>
                <input
                  id="uml-reference-image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Pilih gambar diagram referensi"
                  onChange={(e) => setUmlReferenceImage(e.target.files?.[0] || null)}
                  style={{ width: '100%', marginBottom: '10px' }}
                />
                {umlReferenceImage && (
                  <div style={{ fontSize: '0.76rem', fontWeight: 600, color: '#475569' }}>
                    File aktif: {umlReferenceImage.name}
                  </div>
                )}
              </div>
              <button 
                onClick={handleAnalyzeReferenceImage}
                disabled={isAnalyzingImage || !umlReferenceImage}
                style={{ 
                  background: (isAnalyzingImage || !umlReferenceImage) ? '#cbd5e1' : '#0f172a',
                  border: 'none', 
                  color: 'white', 
                  padding: '0 1rem', 
                  width: '100%', 
                  height: '44px', 
                  borderRadius: '8px',
                  fontSize: '0.88rem',
                  fontWeight: 700, 
                  display: 'flex', 
                  justifyContent: 'center', 
                  alignItems: 'center', 
                  gap: '8px',
                  cursor: (isAnalyzingImage || !umlReferenceImage) ? 'not-allowed' : 'pointer',
                  marginBottom: '10px'
                }}
              >
                {isAnalyzingImage ? <><BrainCircuit size={18} /> Analisis...</> : <><Upload size={18} /> Analisis Gambar UML</>}
              </button>
              
              <label htmlFor="uml-ai-prompt" style={{ display: 'block', color: '#334155', fontSize: '0.82rem', fontWeight: 700, marginBottom: '6px' }}>
                Kebutuhan diagram
              </label>
              <textarea
                id="uml-ai-prompt"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value.slice(0, 6000))}
                placeholder="Deskripsikan diagram atau perubahan yang Anda inginkan..."
                maxLength={6000}
                aria-describedby="uml-prompt-counter"
                disabled={isGeneratingAI}
                style={{ 
                  width: '100%', 
                  minHeight: '100px', 
                  padding: '12px', 
                  fontSize: '0.9rem', 
                  borderRadius: '8px', 
                  border: '1px solid #cbd5e1', 
                  resize: 'vertical',
                  marginBottom: '1rem',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
                onFocus={(e) => e.target.style.borderColor = '#6366f1'}
                onBlur={(e) => e.target.style.borderColor = '#cbd5e1'}
              />
              <div id="uml-prompt-counter" style={{ marginTop: '-0.7rem', marginBottom: '0.8rem', textAlign: 'right', color: '#64748b', fontSize: '0.72rem' }}>
                {aiPrompt.length.toLocaleString('id-ID')} / 6.000 karakter
              </div>
            </div>

            {/* Tombol aksi selalu terlihat walau isi modal panjang */}
            <div style={{ padding: '0.75rem 1.5rem 1.25rem', borderTop: '1px solid #e2e8f0', background: 'white', flexShrink: 0 }}>
              <button 
                onClick={handleGenerateAI}
                disabled={isGeneratingAI || !aiPrompt.trim() || aiNeedsAnswers}
                style={{ 
                  background: (isGeneratingAI || aiNeedsAnswers) ? '#94a3b8' : 'linear-gradient(to right, #4f46e5, #7c3aed)',
                  border: 'none', 
                  color: 'white', 
                  padding: '0 1.5rem', 
                  width: '100%', 
                  height: '44px', 
                  borderRadius: '8px',
                  fontSize: '0.95rem',
                  fontWeight: 600, 
                  display: 'flex', 
                  justifyContent: 'center', 
                  alignItems: 'center', 
                  gap: '8px',
                  cursor: (isGeneratingAI || !aiPrompt.trim() || aiNeedsAnswers) ? 'not-allowed' : 'pointer'
                }}
              >
                {isGeneratingAI
                  ? <><BrainCircuit size={18} /> Mikirin Diagram...</>
                  : aiMode === 'clarify' && aiClarificationQuestions.length === 0
                    ? <><BrainCircuit size={18} /> Tanya Dulu</>
                    : <><BrainCircuit size={18} /> {aiMode === 'clarify' ? 'Lanjutkan Generate' : 'Generate / Update Diagram'}</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}












