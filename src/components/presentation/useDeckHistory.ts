import { useCallback, useRef, useState } from "react";
import type { PresentationDeck } from "@/lib/presentation/model";

const MAX_STEPS = 50;

/** Deck yang sedang diedit beserta riwayat perubahan yang belum disimpan (Urungkan / Ctrl+Z). */
export function useDeckHistory(initial: PresentationDeck) {
  const [deck, setDeckState] = useState(initial);
  const [past, setPast] = useState<PresentationDeck[]>([]);
  const current = useRef(initial);
  const typingIn = useRef("");
  /** `field`: ketikan beruntun di kotak teks yang sama dihitung satu langkah. */
  const setDeck = useCallback((update: PresentationDeck | ((deck: PresentationDeck) => PresentationDeck), field = "") => {
    const before = current.current;
    const next = typeof update === "function" ? update(before) : update;
    if (next === before) return;
    if (!field || field !== typingIn.current) setPast((items) => [...items.slice(1 - MAX_STEPS), before]);
    typingIn.current = field;
    current.current = next; setDeckState(next);
  }, []);
  /** Deck dari server (dimuat ulang atau baru disimpan): riwayat dimulai lagi. */
  const resetDeck = useCallback((next: PresentationDeck) => {
    typingIn.current = ""; current.current = next; setDeckState(next); setPast([]);
  }, []);
  const undoDeck = useCallback(() => {
    const previous = past[past.length - 1];
    if (!previous) return null;
    typingIn.current = ""; current.current = previous; setPast(past.slice(0, -1)); setDeckState(previous);
    return previous;
  }, [past]);
  return { deck, setDeck, resetDeck, undoDeck, canUndo: past.length > 0 };
}
