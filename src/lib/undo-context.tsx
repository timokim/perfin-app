"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

const DEFAULT_DURATION_MS = 8_000;

export interface UndoAction {
  message: string;
  onUndo: () => void | Promise<void>;
  durationMs?: number;
}

interface UndoContextValue {
  showUndo: (action: UndoAction) => void;
  dismiss: () => void;
}

const UndoContext = createContext<UndoContextValue | null>(null);

export function UndoProvider({ children }: { children: ReactNode }) {
  const [action, setAction] = useState<UndoAction | null>(null);
  const [busy, setBusy] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionRef = useRef<UndoAction | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearTimer();
    actionRef.current = null;
    setAction(null);
    setBusy(false);
  }, [clearTimer]);

  const showUndo = useCallback(
    (next: UndoAction) => {
      clearTimer();
      actionRef.current = next;
      setBusy(false);
      setAction(next);
      const ms = next.durationMs ?? DEFAULT_DURATION_MS;
      timerRef.current = setTimeout(() => {
        actionRef.current = null;
        setAction(null);
      }, ms);
    },
    [clearTimer],
  );

  useEffect(() => () => clearTimer(), [clearTimer]);

  async function handleUndo() {
    const current = actionRef.current;
    if (!current || busy) return;
    setBusy(true);
    clearTimer();
    try {
      await current.onUndo();
    } finally {
      actionRef.current = null;
      setAction(null);
      setBusy(false);
    }
  }

  return (
    <UndoContext.Provider value={{ showUndo, dismiss }}>
      {children}
      {action && (
        <div
          className="fixed bottom-5 left-1/2 z-50 flex w-[min(28rem,calc(100%-1.5rem))] -translate-x-1/2 items-center gap-3 rounded-xl border border-line bg-navy px-4 py-3 text-sm text-white shadow-lg animate-rise"
          role="status"
          aria-live="polite"
        >
          <p className="min-w-0 flex-1 font-medium leading-snug">{action.message}</p>
          <button
            type="button"
            className="shrink-0 rounded-lg bg-amber px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-navy transition hover:brightness-110 disabled:opacity-60"
            disabled={busy}
            onClick={() => void handleUndo()}
          >
            {busy ? "Undoing…" : "Undo"}
          </button>
          <button
            type="button"
            className="shrink-0 rounded-md px-1.5 py-1 text-white/70 transition hover:bg-white/10 hover:text-white"
            aria-label="Dismiss"
            disabled={busy}
            onClick={dismiss}
          >
            ✕
          </button>
        </div>
      )}
    </UndoContext.Provider>
  );
}

export function useUndo(): UndoContextValue {
  const ctx = useContext(UndoContext);
  if (!ctx) {
    throw new Error("useUndo must be used within UndoProvider");
  }
  return ctx;
}
