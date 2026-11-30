"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { renderSlideSvg } from "@/lib/presentation/layout";
import { sceneFor } from "@/lib/presentation/design";
import { KIT_TEMPLATES } from "@/lib/presentation/kits";
import { templatePreviewDeck, type KitTemplate } from "@/lib/presentation/sample-deck";
import type { PresentationDeck } from "@/lib/presentation/model";
import styles from "./presentation.module.css";

const GROUP_LABEL = { rapi: "Rapi dan formal", estetik: "Estetik dan kreatif" } as const;

interface Props {
  /** Template yang dibuka pertama (id atau label). */
  initial?: string;
  /** Deck pengguna: bila ada, pratinjau bisa memakai slide pengguna sendiri. */
  deck?: PresentationDeck;
  /** Template yang sedang dipakai deck. */
  currentId?: string;
  actionLabel: string;
  disabled?: boolean;
  onPick: (template: KitTemplate) => void;
  onClose: () => void;
}

/** Galeri template: setiap template bisa dilihat penuh per halaman sebelum dipakai. Tanpa biaya AI. */
export default function TemplateGallery({ initial, deck, currentId, actionLabel, disabled, onPick, onClose }: Props) {
  const start = KIT_TEMPLATES.find((item) => item.id === initial || item.label.toLowerCase() === initial?.toLowerCase()) ?? KIT_TEMPLATES.find((item) => item.id === currentId) ?? KIT_TEMPLATES[0];
  const [selectedId, setSelectedId] = useState(start.id);
  const [page, setPage] = useState(0);
  const [own, setOwn] = useState(!!deck);
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  const selected = KIT_TEMPLATES.find((item) => item.id === selectedId) ?? KIT_TEMPLATES[0];

  // Sampul setiap template sekali saja; halaman lengkap hanya untuk template yang sedang dilihat.
  const covers = useMemo(() => KIT_TEMPLATES.map((template) => ({ template, svg: renderSlideSvg(sceneFor(templatePreviewDeck(template), 0)) })), []);
  const preview = useMemo(() => templatePreviewDeck(selected, own ? deck : undefined), [selected, own, deck]);
  const pages = useMemo(() => preview.slides.map((_, i) => renderSlideSvg(sceneFor(preview, i))), [preview]);
  const visible = Math.min(page, pages.length - 1);
  const count = useRef(pages.length);
  useEffect(() => { count.current = pages.length; }, [pages.length]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    box.current?.focus();
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close.current(); }
      if (event.key === "ArrowRight") setPage((value) => Math.min(count.current - 1, value + 1));
      if (event.key === "ArrowLeft") setPage((value) => Math.max(0, value - 1));
    };
    window.addEventListener("keydown", key);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener("keydown", key); previousFocus?.focus(); };
  }, []);

  const choose = (id: string) => { setSelectedId(id); setPage(0); };
  const groups = (["rapi", "estetik"] as const).map((group) => ({ group, items: covers.filter(({ template }) => template.group === group) }));

  return <div className={styles.galleryBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.gallery} ref={box} role="dialog" aria-modal="true" aria-label="Galeri template presentasi" tabIndex={-1}>
      <header className={styles.galleryHead}>
        <div><h2>Galeri template</h2><p>Lihat semua halaman setiap template, lalu pilih yang paling cocok. Mengganti template tidak memakai kuota AI.</p></div>
        <button type="button" onClick={onClose} aria-label="Tutup galeri"><X size={20} /></button>
      </header>
      <div className={styles.galleryBody}>
        <nav className={styles.galleryList} aria-label="Daftar template">
          {groups.map(({ group, items }) => <section key={group}>
            <h3>{GROUP_LABEL[group]}</h3>
            {items.map(({ template, svg }) => <button key={template.id} type="button" aria-pressed={template.id === selected.id} onClick={() => choose(template.id)}>
              <span className={styles.mini} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
              <strong>{template.label}{template.id === currentId && <em> (dipakai)</em>}</strong>
            </button>)}
          </section>)}
        </nav>
        <section className={styles.galleryMain} aria-label={`Pratinjau ${selected.label}`}>
          <div className={styles.galleryTitle}>
            <div><h3>{selected.label}</h3><p>{selected.description}</p></div>
            {deck && <div className={styles.gallerySwitch} role="group" aria-label="Isi pratinjau">
              <button type="button" aria-pressed={own} onClick={() => { setOwn(true); setPage(0); }}>Slide Anda</button>
              <button type="button" aria-pressed={!own} onClick={() => { setOwn(false); setPage(0); }}>Contoh isi</button>
            </div>}
          </div>
          <div className={styles.galleryStage}>
            <button type="button" className={styles.galleryArrow} disabled={visible <= 0} onClick={() => setPage(Math.max(0, visible - 1))} aria-label="Halaman sebelumnya"><ArrowLeft size={20} /></button>
            <div className={styles.gallerySlide} role="img" aria-label={`Halaman ${visible + 1}: ${preview.slides[visible]?.title ?? ""}`} dangerouslySetInnerHTML={{ __html: pages[visible] ?? "" }} />
            <button type="button" className={styles.galleryArrow} disabled={visible >= pages.length - 1} onClick={() => setPage(Math.min(pages.length - 1, visible + 1))} aria-label="Halaman berikutnya"><ArrowRight size={20} /></button>
          </div>
          <p className={styles.galleryCount} aria-live="polite">Halaman {visible + 1} dari {pages.length}</p>
          <div className={styles.galleryStrip} aria-label="Semua halaman">
            {pages.map((svg, i) => <button key={preview.slides[i].id} type="button" aria-current={i === visible ? "true" : undefined} onClick={() => setPage(i)} aria-label={`Lihat halaman ${i + 1}`}>
              <span className={styles.mini} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
            </button>)}
          </div>
        </section>
      </div>
      <footer className={styles.galleryFoot}>
        <small>{deck ? "Isi, urutan, gambar, dan posisi objek tetap. Versi sebelumnya bisa dipulihkan dari tab Versi." : "Isi contoh hanya untuk pratinjau. Slide Anda disusun AI dari bahan dan percakapan."}</small>
        <button type="button" onClick={onClose}>Batal</button>
        <button type="button" className={styles.primary} disabled={disabled || selected.id === currentId} onClick={() => onPick(selected)}><Check size={16} /> {selected.id === currentId ? "Sedang dipakai" : actionLabel}</button>
      </footer>
    </div>
  </div>;
}
