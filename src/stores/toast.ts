"use client";
import { create } from "zustand";
import { uid } from "@/utils/misc";

export type ToastKind = "info" | "success" | "warning" | "error";

export interface Toast {
  id: string;
  kind: ToastKind;
  message: string;
}

interface ToastState {
  toasts: Toast[];
  push: (kind: ToastKind, message: string, timeoutMs?: number) => void;
  dismiss: (id: string) => void;
}

export const useToasts = create<ToastState>((set, get) => ({
  toasts: [],
  push: (kind, message, timeoutMs) => {
    const id = uid("t");
    set({ toasts: [...get().toasts.slice(-4), { id, kind, message }] });
    const ms = timeoutMs ?? (kind === "error" ? 9000 : 5000);
    if (ms > 0) setTimeout(() => get().dismiss(id), ms);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export const toast = {
  info: (m: string) => useToasts.getState().push("info", m),
  success: (m: string) => useToasts.getState().push("success", m),
  warning: (m: string) => useToasts.getState().push("warning", m, 8000),
  error: (m: string) => useToasts.getState().push("error", m),
};
