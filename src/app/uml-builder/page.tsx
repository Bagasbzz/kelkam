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
import { Zap, CheckCircle2, Square, HelpCircle, BrainCircuit, X } from 'lucide-react';
import { autoLayoutDiagram, validateDiagramData } from '@/lib/uml/diagram-guard';
import { fitTerminators, lifelineWidth, nodeSizeFor, wrapTerminatorText } from '@/lib/uml/node-size';
import { LANE_WIDTH, resolveLaneWidth, sequenceGap } from '@/lib/uml/theme';
import { renderDiagramForPrint } from '@/lib/uml/print';
import { authenticatedFetch } from "@/components/AuthProvider";
import { advanceArtifact } from '@/lib/studio/engine';
import { loadStudioWorkspace, saveStudioWorkspace } from '@/lib/studio/project-store';
import DiagramChatPanel from '@/components/diagram/DiagramChatPanel';
import {
  createDiagramProject, deleteDiagramProject, deleteDiagramTab, getDiagramProject, listDiagramProjects, renameDiagramProject,
  restoreDiagramVersion, saveDiagram, type DiagramProject, type DiagramProjectSummary, type DiagramTab,
} from '@/lib/client/diagram-api';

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

interface LegacyReportDiagram {
  id: string;
  title?: string;
  caption?: string;
  [key: string]: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const isLegacyReportDiagram = (value: unknown): value is LegacyReportDiagram => (
  isRecord(value) && typeof value.id === 'string'
);

const LEGACY_STORAGE_KEY = 'uml-diagram-projects-v2';
const MIGRATED_KEY = 'uml-diagram-migrated-v1';
const LAST_PROJECT_KEY = 'uml-diagram-last-project';

const diagramTypeLabel = (type: DiagramType) => (type === 'erd' ? 'ERD' : `${type.charAt(0).toUpperCase()}${type.slice(1)} Diagram`);

/** Diagram lama per jenis di localStorage (sebelum U2), untuk dipindah sekali ke proyek di server. */
function readLegacyDiagrams(): Array<{ type: DiagramType; title: string; data: { nodes: DiagramNode[]; edges: DiagramEdge[]; lanes: string[] } }> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) || 'null');
    if (!isRecord(parsed) || !isRecord(parsed.projects)) return [];
    return Object.entries(parsed.projects).flatMap(([type, value]) => {
      if (!isDiagramType(type) || !isRecord(value) || !Array.isArray(value.nodes) || !value.nodes.length) return [];
      const nodes = fitTerminators(value.nodes as DiagramNode[]);
      const edges = dropOrphanEdges(nodes, Array.isArray(value.edges) ? value.edges as DiagramEdge[] : []);
      const lanes = Array.from(new Set(nodes.map((node) => node.lane).filter((lane): lane is string => !!lane)));
      return [{ type, title: diagramTypeLabel(type), data: { nodes, edges, lanes } }];
    });
  } catch {
    return [];
  }
}

/** Buang edge yang ujungnya tidak ada di daftar node (sisa dari proyek lain / stream yang terpotong). */
function dropOrphanEdges(nodes: DiagramNode[], edges: DiagramEdge[]): DiagramEdge[] {
  const ids = new Set(nodes.map((n) => n.id));
  return edges.filter((e) => ids.has(e.fromId) && ids.has(e.toId));
}

const tabChip = (on: boolean): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: 220, padding: '6px 10px', borderRadius: 8, border: `1px solid ${on ? '#4f46e5' : '#e2e8f0'}`, background: on ? '#eef2ff' : 'white', color: on ? '#3730a3' : '#334155', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' });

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
  // Chat AI Diagram (U2): proyek di server, tab per diagram, simpan otomatis.
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [chatPrefill, setChatPrefill] = useState('');
  const [cloudProject, setCloudProject] = useState<DiagramProject | null>(null);
  const [cloudProjects, setCloudProjects] = useState<DiagramProjectSummary[]>([]);
  const [activeDiagramId, setActiveDiagramId] = useState<string | null>(null);
  const [cloudStatus, setCloudStatus] = useState<'loading' | 'ready' | 'saving' | 'saved' | 'error' | 'offline'>('loading');
  /** Bertambah setiap edit manual; simpan otomatis hanya bila ada edit sejak diagram dimuat. */
  const editCountRef = useRef(0);
  /** id null = diagram baru yang belum tersimpan; null seluruhnya = tidak disimpan otomatis (mis. diagram dari Laporan). */
  const loadedRef = useRef<{ id: string | null; updatedAt: string; editCount: number } | null>(null);
  const [diagramMeta, setDiagramMeta] = useState<DiagramMeta>({ lanes: [] });
  const [isApprovingToReport, setIsApprovingToReport] = useState(false);
  const loadedPrefillRef = useRef(false);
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


  const matchesDecisionLabel = useCallback((label: string | undefined, kind: 'yes' | 'no') => {
    const normalized = (label || '').trim().toLowerCase();
    return kind === 'yes'
      ? normalized === 'yes' || normalized === 'ya'
      : normalized === 'no' || normalized === 'tidak';
  }, []);

  const saveToHistory = useCallback(() => {
    editCountRef.current += 1;
    setHistory((prev) => [...prev, { nodes: [...nodes], edges: [...edges] }]);
    setRedoStack([]);
  }, [nodes, edges]);


  const handleNudge = useCallback((id: string, dx: number, dy: number) => {
    editCountRef.current += 1;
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
        // Diagram dari laporan tampil di kanvas; permintaan AI-nya diisikan ke chat (bukan modal lama).
        if (parsed.prompt) setChatPrefill(String(parsed.prompt).slice(0, 4000));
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
        setIsChatOpen(restoredNodes.length === 0);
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

  // --- Proyek Diagram di server (U2): tab per diagram, simpan otomatis, pindahan sekali dari browser ---
  const cloudIdRef = useRef<string | null>(null);
  const knownIdsRef = useRef<Set<string> | null>(null);
  const canvasRef = useRef({ nodes, edges, diagramType, diagramMeta });
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => { canvasRef.current = { nodes, edges, diagramType, diagramMeta }; }, [nodes, edges, diagramType, diagramMeta]);
  useEffect(() => { cloudIdRef.current = cloudProject?.id ?? null; }, [cloudProject?.id]);

  const clearCanvas = useCallback((type?: DiagramType) => {
    setHistory([]); setRedoStack([]); setParentId(''); setSelectedNodeId(null);
    setNodes([]); setEdges([]);
    if (type) setDiagramType(type);
    setDiagramMeta((prev) => ({ ...prev, title: undefined, lanes: [], laneWidth: undefined }));
    setActiveDiagramId(null);
    loadedRef.current = { id: null, updatedAt: '', editCount: editCountRef.current };
  }, []);

  /** Tampilkan satu diagram proyek di kanvas (kaitan ke laporan, bila ada, tetap dipertahankan). */
  const showDiagram = useCallback((item: DiagramTab) => {
    const loadedNodes = item.data.nodes as DiagramNode[];
    setHistory([]); setRedoStack([]); setParentId(''); setSelectedNodeId(null);
    setNodes(loadedNodes);
    setEdges(dropOrphanEdges(loadedNodes, item.data.edges as DiagramEdge[]));
    setDiagramType(item.type);
    setDiagramMeta((prev) => ({ ...prev, title: item.title, lanes: item.data.lanes ?? [], laneWidth: item.data.laneWidth }));
    setActiveDiagramId(item.id);
    loadedPrefillRef.current = false;
    loadedRef.current = { id: item.id, updatedAt: item.updatedAt, editCount: editCountRef.current };
  }, []);

  /**
   * Terapkan data proyek terbaru. Diagram baru dari AI langsung dibuka, diagram yang sedang dibuka dimuat ulang bila
   * AI merevisinya, kecuali pengguna masih punya edit yang belum tersimpan.
   */
  const applyProject = useCallback((project: DiagramProject, openId?: string | null) => {
    setCloudProject(project);
    localStorage.setItem(LAST_PROJECT_KEY, project.id);
    setCloudProjects((list) => {
      const summary = { id: project.id, title: project.title, diagrams: project.diagrams.length, updatedAt: project.updatedAt };
      return list.some((p) => p.id === project.id) ? list.map((p) => (p.id === project.id ? summary : p)) : [summary, ...list];
    });
    const loaded = loadedRef.current;
    const known = knownIdsRef.current;
    const unsaved = loaded ? loaded.editCount !== editCountRef.current : loadedPrefillRef.current && editCountRef.current > 0;
    const find = (id: string | null | undefined) => (id ? project.diagrams.find((d) => d.id === id) : undefined);
    let target = find(openId);
    if (!target && !unsaved) {
      const fresh = known ? project.diagrams.filter((d) => !known.has(d.id)) : [];
      const current = find(loaded?.id);
      if (fresh.length) target = fresh[fresh.length - 1];
      else if (current && loaded && current.updatedAt !== loaded.updatedAt) target = current;
      else if (!known && !loadedPrefillRef.current && !loaded?.id && project.diagrams.length) {
        target = [...project.diagrams].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      }
    }
    knownIdsRef.current = new Set(project.diagrams.map((d) => d.id));
    if (target) { showDiagram(target); return; }
    if (loaded?.id && !find(loaded.id)) clearCanvas();
    else if (!loaded && !loadedPrefillRef.current) loadedRef.current = { id: null, updatedAt: '', editCount: editCountRef.current };
  }, [clearCanvas, showDiagram]);

  const refreshProject = useCallback(async (project?: DiagramProject) => {
    const id = project?.id ?? cloudIdRef.current;
    if (!id) return;
    try { applyProject(project ?? await getDiagramProject(id)); }
    catch (error) { showToast(getErrorMessage(error, 'Gagal memuat proyek diagram.')); }
  }, [applyProject, showToast]);

  // Muat proyek terakhir; diagram lama di penyimpanan browser dipindah sekali ke proyek di server.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        let list = await listDiagramProjects();
        const legacy = localStorage.getItem(MIGRATED_KEY) ? [] : readLegacyDiagrams();
        let project: DiagramProject | null = null;
        if (legacy.length || !list.length) {
          project = await createDiagramProject(legacy.length && list.length ? 'Diagram lama dari perangkat ini' : 'Proyek Diagram', legacy);
          list = [{ id: project.id, title: project.title, diagrams: project.diagrams.length, updatedAt: project.updatedAt }, ...list];
        }
        localStorage.setItem(MIGRATED_KEY, '1');
        if (!project) {
          const last = localStorage.getItem(LAST_PROJECT_KEY);
          project = await getDiagramProject(list.find((p) => p.id === last)?.id ?? list[0].id);
        }
        if (!alive) return;
        setCloudProjects(list);
        applyProject(project);
        setCloudStatus('ready');
      } catch (error) {
        console.error('Gagal memuat proyek diagram:', error);
        if (alive) setCloudStatus('offline');
      }
    })();
    return () => { alive = false; };
  }, [applyProject]);

  /** Simpan edit manual ke server (berurutan, satu per satu). */
  const flushSave = useCallback(() => {
    saveChainRef.current = saveChainRef.current.then(async () => {
      const projectId = cloudIdRef.current;
      const loaded = loadedRef.current;
      const editCount = editCountRef.current;
      const c = canvasRef.current;
      if (!projectId || !loaded || loaded.editCount === editCount || (!loaded.id && !c.nodes.length)) return;
      setCloudStatus('saving');
      try {
        const lanes = c.diagramMeta.lanes;
        const result = await saveDiagram(projectId, {
          ...(loaded.id ? { diagramId: loaded.id } : {}),
          type: c.diagramType,
          title: c.diagramMeta.title || diagramTypeLabel(c.diagramType),
          data: { nodes: c.nodes, edges: c.edges, lanes, ...(lanes.length && c.diagramMeta.laneWidth ? { laneWidth: c.diagramMeta.laneWidth } : {}) },
        });
        const item = result.project.diagrams.find((d) => d.id === result.diagramId);
        // Diagram yang sama masih terbuka: catat versi tersimpan tanpa memuat ulang kanvas.
        if (loadedRef.current === loaded) loadedRef.current = { id: result.diagramId, updatedAt: item?.updatedAt ?? '', editCount };
        knownIdsRef.current?.add(result.diagramId);
        if (!loaded.id && loadedRef.current?.id === result.diagramId) setActiveDiagramId(result.diagramId);
        setCloudProject(result.project);
        setCloudStatus('saved');
      } catch (error) {
        setCloudStatus('error');
        showToast(getErrorMessage(error, 'Gagal menyimpan diagram.'));
      }
    });
    return saveChainRef.current;
  }, [showToast]);

  useEffect(() => {
    const loaded = loadedRef.current;
    if (!cloudProject?.id || !loaded || loaded.editCount === editCountRef.current) return;
    const timer = window.setTimeout(() => { void flushSave(); }, 1500);
    return () => window.clearTimeout(timer);
  }, [cloudProject?.id, nodes, edges, diagramType, diagramMeta.lanes, diagramMeta.laneWidth, diagramMeta.title, flushSave]);

  const openTab = useCallback(async (diagramId: string) => {
    await flushSave();
    const item = cloudProject?.diagrams.find((d) => d.id === diagramId);
    if (item) showDiagram(item);
  }, [cloudProject, flushSave, showDiagram]);

  const handleDeleteTab = useCallback(async (diagramId: string) => {
    const item = cloudProject?.diagrams.find((d) => d.id === diagramId);
    if (!cloudProject || !item || !confirm(`Hapus diagram "${item.title}" dari proyek?`)) return;
    try { applyProject(await deleteDiagramTab(cloudProject.id, diagramId)); }
    catch (error) { showToast(getErrorMessage(error, 'Gagal menghapus diagram.')); }
  }, [applyProject, cloudProject, showToast]);

  const handleRestoreVersion = useCallback(async (index: number) => {
    const item = cloudProject?.diagrams.find((d) => d.id === activeDiagramId);
    const version = item?.versions[index];
    if (!cloudProject || !item || !version) return;
    if (!confirm(`Pulihkan versi ${new Date(version.at).toLocaleString('id-ID')} (${version.source === 'ai' ? 'AI' : 'edit manual'})? Versi sekarang tetap tersimpan di riwayat.`)) return;
    await flushSave();
    try { applyProject(await restoreDiagramVersion(cloudProject.id, item.id, index), item.id); showToast('Versi lama dipulihkan.'); }
    catch (error) { showToast(getErrorMessage(error, 'Gagal memulihkan versi.')); }
  }, [activeDiagramId, applyProject, cloudProject, flushSave, showToast]);

  const switchProject = useCallback(async (projectId: string) => {
    await flushSave();
    try {
      const project = await getDiagramProject(projectId);
      knownIdsRef.current = null;
      clearCanvas();
      loadedRef.current = null;
      applyProject(project);
    } catch (error) { showToast(getErrorMessage(error, 'Gagal membuka proyek.')); }
  }, [applyProject, clearCanvas, flushSave, showToast]);

  const handleNewProject = useCallback(async () => {
    const title = prompt('Nama proyek diagram baru:', 'Proyek Diagram');
    if (title === null) return;
    await flushSave();
    try {
      const project = await createDiagramProject(title.trim() || 'Proyek Diagram');
      knownIdsRef.current = null;
      clearCanvas();
      applyProject(project);
      setIsChatOpen(true);
    } catch (error) { showToast(getErrorMessage(error, 'Gagal membuat proyek.')); }
  }, [applyProject, clearCanvas, flushSave, showToast]);

  const handleRenameProject = useCallback(async () => {
    if (!cloudProject) return;
    const title = prompt('Ganti nama proyek:', cloudProject.title);
    if (!title?.trim()) return;
    try { applyProject(await renameDiagramProject(cloudProject.id, title.trim())); }
    catch (error) { showToast(getErrorMessage(error, 'Gagal mengganti nama proyek.')); }
  }, [applyProject, cloudProject, showToast]);

  const handleDeleteProject = useCallback(async () => {
    if (!cloudProject || !confirm(`Hapus proyek "${cloudProject.title}" beserta ${cloudProject.diagrams.length} diagram dan riwayat chatnya? Tindakan ini tidak bisa dibatalkan.`)) return;
    try {
      await deleteDiagramProject(cloudProject.id);
      const rest = cloudProjects.filter((p) => p.id !== cloudProject.id);
      setCloudProjects(rest);
      loadedRef.current = null;
      if (rest.length) await switchProject(rest[0].id);
      else { knownIdsRef.current = null; clearCanvas(); applyProject(await createDiagramProject('Proyek Diagram')); }
    } catch (error) { showToast(getErrorMessage(error, 'Gagal menghapus proyek.')); }
  }, [applyProject, clearCanvas, cloudProject, cloudProjects, showToast, switchProject]);

  /** Ganti jenis: tab kosong diubah jenisnya; selain itu dibuat tab diagram baru. */
  const handleSwitchDiagram = useCallback(async (newType: DiagramType) => {
    if (newType === diagramType) return;
    if (!cloudProject) { clearCanvas(newType); return; }
    await flushSave();
    const empty = { nodes: [], edges: [], lanes: [] };
    try {
      const result = await saveDiagram(cloudProject.id, {
        ...(activeDiagramId && !nodes.length ? { diagramId: activeDiagramId } : {}),
        type: newType, title: diagramTypeLabel(newType), data: empty,
      });
      applyProject(result.project, result.diagramId);
    } catch (error) { showToast(getErrorMessage(error, 'Gagal membuat diagram baru.')); }
  }, [activeDiagramId, applyProject, clearCanvas, cloudProject, diagramType, flushSave, nodes.length, showToast]);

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



  const handleClearProject = useCallback(() => {
    if (confirm(`Kosongkan seluruh diagram ${diagramType.toUpperCase()}? Tindakan ini masih bisa dibatalkan dengan Undo.`)) {
      saveToHistory();
      setNodes([]);
      setEdges([]);
      setParentId('');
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
    editCountRef.current += 1;
    const lastHistory = history[history.length - 1];
    setRedoStack(prev => [...prev, { nodes: [...nodes], edges: [...edges] }]);
    setNodes(lastHistory.nodes);
    setEdges(lastHistory.edges);
    setHistory((prev) => prev.slice(0, -1));
  }, [history, nodes, edges]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    editCountRef.current += 1;
    const nextRedo = redoStack[redoStack.length - 1];
    setHistory(prev => [...prev, { nodes: [...nodes], edges: [...edges] }]);
    setNodes(nextRedo.nodes);
    setEdges(nextRedo.edges);
    setRedoStack(prev => prev.slice(0, -1));
  }, [redoStack, nodes, edges]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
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
  }, [selectedNodeId, handleUndo, handleRedo, handleDeleteNode]);

  const adjustZoom = useCallback((delta: number) => {
    setZoomLevel(prev => Math.min(200, Math.max(25, prev + delta)));
  }, []);

  const handleDownload = useCallback(() => {
    if (nodes.length === 0) {
      showToast('Belum ada elemen untuk diekspor.');
      return;
    }
    // Ekspor memakai renderer laporan + aturan cetak (U3): bingkai mencakup lane, garis, dan label;
    // diagram yang terlalu kecil saat dicetak dipecah di antara baris/kelompok, bukan dipotong tiap 2.000 px.
    const lanes = diagramMeta.lanes.length
      ? diagramMeta.lanes
      : (Array.from(new Set(nodes.map((node) => node.lane).filter(Boolean))) as string[]);
    const laneWidth = lanes.length ? resolveLaneWidth(nodes, lanes, diagramMeta.laneWidth) : undefined;
    let parts: string[];
    try {
      parts = renderDiagramForPrint({ nodes, edges, lanes, laneWidth }, diagramType).parts.map((part) => part.svg);
    } catch (error) {
      console.error('Ekspor PNG gagal disusun:', error);
      showToast('Ekspor PNG gagal. Coba rapikan diagram lalu ulangi.');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const rasterize = (svg: string, index: number) => new Promise<void>((resolve, reject) => {
      const viewBox = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
      const width = Number(viewBox?.[3] ?? 800);
      const height = Number(viewBox?.[4] ?? 600);
      const image = new Image();
      image.onload = () => {
        const scale = 2;
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(width * scale);
        canvas.height = Math.ceil(height * scale);
        const context = canvas.getContext('2d');
        if (!context) { reject(new Error('canvas')); return; }
        context.fillStyle = 'white';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const link = document.createElement('a');
        link.href = canvas.toDataURL('image/png');
        link.download = `diagram-${diagramType}-${stamp}${parts.length > 1 ? `-bagian${index + 1}-dari${parts.length}` : ''}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        resolve();
      };
      image.onerror = () => reject(new Error('image'));
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    });
    void (async () => {
      try {
        for (let i = 0; i < parts.length; i += 1) await rasterize(parts[i], i);
        showToast(parts.length > 1
          ? `Diagram terlalu besar untuk dicetak dalam satu gambar, disimpan menjadi ${parts.length} bagian.`
          : 'Diagram berhasil diekspor sebagai PNG.');
      } catch {
        showToast('Ekspor PNG gagal. Coba rapikan diagram lalu ulangi.');
      }
    })();
  }, [nodes, edges, diagramType, diagramMeta.lanes, diagramMeta.laneWidth, showToast]);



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
        <button
          type="button"
          onClick={() => setSelectedNodeId(null)}
          aria-label="Tutup properti elemen"
          title="Tutup dan kembali ke diagram"
          style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '9999px', border: '1px solid #e2e8f0', background: 'white', color: '#64748b', cursor: 'pointer' }}
        >
          <X size={14} />
        </button>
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


  const activeTab = cloudProject?.diagrams.find((d) => d.id === activeDiagramId);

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
                <li>Untuk hasil otomatis, buka <strong>chat AI</strong> (tombol bulat di kanan bawah). Lampirkan kode, dokumen, atau gambar bila ada. Semua diagram tersimpan otomatis per proyek.</li>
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
              <span role="status" aria-live="polite" title={cloudStatus === 'offline' ? 'Proyek di server tidak bisa dimuat; perubahan tidak tersimpan.' : undefined} style={{ fontSize: '0.75rem', fontWeight: 700, color: cloudStatus === 'error' || cloudStatus === 'offline' ? '#b91c1c' : '#64748b', padding: '0 6px', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <IconSave /> {cloudStatus === 'saving' ? 'Menyimpan…' : cloudStatus === 'saved' ? 'Tersimpan' : cloudStatus === 'error' ? 'Gagal menyimpan' : cloudStatus === 'offline' ? 'Tidak tersimpan' : cloudStatus === 'loading' ? 'Memuat…' : activeDiagramId ? 'Tersimpan otomatis' : 'Simpan otomatis'}
              </span>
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
              <label htmlFor="diagram-type">{cloudProject ? 'Jenis Diagram (diagram baru)' : 'Jenis Diagram'}</label>
              <select id="diagram-type" value={diagramType} onChange={(e) => void handleSwitchDiagram(e.target.value as DiagramType)}>
                {DIAGRAM_TYPES.map((type) => <option key={type} value={type}>{diagramTypeLabel(type)}</option>)}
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
          {cloudProject && (
              <div role="tablist" aria-label="Diagram dalam proyek" style={{ position: 'sticky', top: 0, left: 0, zIndex: 5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '8px 10px', background: 'rgba(248, 250, 252, 0.96)', borderBottom: '1px solid #e2e8f0' }}>
                <select aria-label="Proyek diagram" value={cloudProject.id} onChange={(e) => void switchProject(e.target.value)} style={{ maxWidth: 200, height: 32, fontSize: '0.78rem', fontWeight: 700, borderRadius: 8, border: '1px solid #cbd5e1', padding: '0 6px' }}>
                  {cloudProjects.map((p) => <option key={p.id} value={p.id}>{p.title} ({p.diagrams})</option>)}
                </select>
                <button type="button" onClick={() => void handleNewProject()} style={tabChip(false)} title="Proyek diagram baru">+ Proyek</button>
                <button type="button" onClick={() => void handleRenameProject()} style={tabChip(false)} title="Ganti nama proyek">Ganti nama</button>
                <button type="button" onClick={() => void handleDeleteProject()} style={{ ...tabChip(false), color: '#b91c1c' }} title="Hapus proyek ini">Hapus proyek</button>
                <span style={{ width: 1, height: 20, background: '#cbd5e1', margin: '0 2px' }} />
                {cloudProject.diagrams.map((d) => (
                  <span key={d.id} style={tabChip(d.id === activeDiagramId)}>
                    <button type="button" role="tab" aria-selected={d.id === activeDiagramId} onClick={() => void openTab(d.id)} title={`${d.title} (${diagramTypeLabel(d.type)})`} style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.title}</button>
                    <button type="button" aria-label={`Hapus diagram ${d.title}`} onClick={() => void handleDeleteTab(d.id)} style={{ background: 'none', border: 'none', padding: '0 2px', color: '#94a3b8', cursor: 'pointer' }}><X size={12} /></button>
                  </span>
                ))}
                {!cloudProject.diagrams.length && <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Belum ada diagram. Minta ke AI lewat tombol chat, atau mulai menggambar.</span>}
                {activeTab && activeTab.versions.length > 0 && (
                  <select aria-label="Riwayat versi diagram" value="" onChange={(e) => { if (e.target.value !== '') void handleRestoreVersion(Number(e.target.value)); }} style={{ marginLeft: 'auto', height: 32, fontSize: '0.78rem', borderRadius: 8, border: '1px solid #cbd5e1', padding: '0 6px' }}>
                    <option value="">Riwayat ({activeTab.versions.length})</option>
                    {activeTab.versions.map((v, i) => <option key={`${v.at}-${i}`} value={i}>{new Date(v.at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })} · {v.source === 'ai' ? 'AI' : 'manual'}</option>)}
                  </select>
                )}
              </div>
          )}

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
        <div className={styles.aiFab} style={isChatOpen ? { display: 'none' } : undefined}>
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
            setIsChatOpen(true);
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

      {isChatOpen && cloudProject && (
        <DiagramChatPanel
          key={cloudProject.id}
          project={cloudProject}
          activeDiagramId={activeDiagramId}
          initialPrompt={chatPrefill}
          onProject={refreshProject}
          onOpenDiagram={(id) => void openTab(id)}
          onClose={() => setIsChatOpen(false)}
        />
      )}
      {isChatOpen && !cloudProject && (
        <div role="alert" style={{ position: "fixed", right: 16, bottom: 16, zIndex: 1000, maxWidth: 360, background: "white", border: "1px solid #fecaca", borderRadius: 12, padding: "12px 14px", fontSize: "0.85rem", color: "#7f1d1d", boxShadow: "0 10px 30px rgba(15,23,42,0.2)" }}>
          {cloudStatus === "loading" ? "Memuat proyek diagram…" : "Proyek diagram belum bisa dimuat dari server. Muat ulang halaman lalu coba lagi."}
          <button type="button" onClick={() => setIsChatOpen(false)} style={{ marginLeft: 8, border: "none", background: "none", color: "#b91c1c", fontWeight: 700, cursor: "pointer" }}>Tutup</button>
        </div>
      )}
    </div>
  );
}












