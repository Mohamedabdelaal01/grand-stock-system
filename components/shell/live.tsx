"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

type Listener = (e: { type: string; ids: string[] }) => void;
const Ctx = createContext<{ subscribe: (l: Listener) => () => void; connected: boolean }>({
  subscribe: () => () => {},
  connected: false,
});

/**
 * One EventSource per tab. On every committed server event it invalidates TanStack Query keys
 * and refreshes server components (debounced). Falls back to a 20s refresh when disconnected.
 */
export function LiveProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const qc = useQueryClient();
  const listeners = useRef(new Set<Listener>());
  const [connected, setConnected] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const es = new EventSource("/api/stream");
    const refresh = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => router.refresh(), 300);
    };
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.addEventListener("app", (m) => {
      try {
        const e = JSON.parse((m as MessageEvent).data) as { type: string; ids: string[] };
        qc.invalidateQueries({ queryKey: [e.type] });
        if (e.type === "notification") qc.invalidateQueries({ queryKey: ["notifications"] });
        listeners.current.forEach((l) => l(e));
        refresh();
      } catch {
        /* ignore */
      }
    });
    const fallback = setInterval(() => {
      if (es.readyState !== EventSource.OPEN && document.visibilityState === "visible") router.refresh();
    }, 20_000);
    return () => {
      es.close();
      clearInterval(fallback);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [router, qc]);

  // Stable across renders so subscribers don't drop and re-add themselves on every refresh.
  const subscribe = useCallback((l: Listener) => {
    listeners.current.add(l);
    return () => {
      listeners.current.delete(l);
    };
  }, []);
  const value = useMemo(() => ({ connected, subscribe }), [connected, subscribe]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLive() {
  return useContext(Ctx);
}
