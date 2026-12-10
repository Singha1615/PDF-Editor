import { t } from "@/lib/i18n";
/**
 * Undo/redo over immutable snapshots of the document model.
 *
 * The model contains only page references and editing objects, never PDF bytes, and
 * every update creates new objects only along the changed path (structural sharing),
 * so each history entry costs roughly the size of what changed, not the whole document.
 */
export interface HistoryEntry<T> {
  state: T;
  label: string;
}

export interface History<T> {
  past: HistoryEntry<T>[];
  present: T;
  presentLabel: string;
  future: HistoryEntry<T>[];
  /** Key and time of the last push, used to merge rapid edits (typing, sliders). */
  lastKey?: string;
  lastAt?: number;
}

export const HISTORY_LIMIT = 200;
export const COALESCE_MS = 800;

export function createHistory<T>(initial: T): History<T> {
  return { past: [], present: initial, presentLabel: t("hist.open"), future: [] };
}

export function pushHistory<T>(
  h: History<T>,
  next: T,
  label: string,
  opts: { coalesceKey?: string; now?: number } = {},
): History<T> {
  if (next === h.present) return h;
  const now = opts.now ?? Date.now();
  if (opts.coalesceKey && h.lastKey === opts.coalesceKey && h.lastAt !== undefined && now - h.lastAt < COALESCE_MS) {
    // Replace the present state but keep the same undo point.
    return { ...h, present: next, presentLabel: label, future: [], lastAt: now };
  }
  const past = [...h.past, { state: h.present, label: h.presentLabel }];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, present: next, presentLabel: label, future: [], lastKey: opts.coalesceKey, lastAt: now };
}

export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  const prev = h.past[h.past.length - 1];
  return {
    past: h.past.slice(0, -1),
    present: prev.state,
    presentLabel: prev.label,
    future: [{ state: h.present, label: h.presentLabel }, ...h.future],
  };
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  const [next, ...rest] = h.future;
  return {
    past: [...h.past, { state: h.present, label: h.presentLabel }],
    present: next.state,
    presentLabel: next.label,
    future: rest,
  };
}

export const canUndo = <T>(h: History<T>) => h.past.length > 0;
export const canRedo = <T>(h: History<T>) => h.future.length > 0;
