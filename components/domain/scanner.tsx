"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Keyboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface ScanOutcome {
  ok: boolean;
  message: string;
  /** Optional extra line (piece name, counter…). */
  detail?: string;
}

interface Log extends ScanOutcome {
  at: number;
  code: string;
}

/**
 * Camera QR scanning (@zxing/browser) with a manual serial entry that is always available —
 * labels get damaged and cameras get denied. Each scan result is announced (aria-live),
 * vibrates on phones, and shows in a short history. The same code is ignored for 2.5s so
 * a label held in front of the camera is not processed twice.
 */
export function Scanner({
  onScan,
  history = 5,
  placeholder = "اكتب السيريال (مثال 1234 أو U-001234)",
  autoStart = false,
  className,
}: {
  onScan: (code: string) => Promise<ScanOutcome>;
  history?: number;
  placeholder?: string;
  autoStart?: boolean;
  className?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<{ stop: () => void } | null>(null);
  const busy = useRef(false);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const [camera, setCamera] = useState<"off" | "starting" | "on" | "denied">("off");
  const [manual, setManual] = useState("");
  const [logs, setLogs] = useState<Log[]>([]);
  const [working, setWorking] = useState(false);

  const handle = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (!code || busy.current) return;
      const now = Date.now();
      if (last.current.code === code && now - last.current.at < 2500) return;
      last.current = { code, at: now };
      busy.current = true;
      setWorking(true);
      let out: ScanOutcome;
      try {
        out = await onScan(code);
      } catch {
        out = { ok: false, message: "ما اتسجلش — النت فيه مشكلة، امسح تاني" };
      }
      busy.current = false;
      setWorking(false);
      if (typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(out.ok ? 60 : [80, 60, 80]);
      setLogs((l) => [{ ...out, code, at: now }, ...l].slice(0, history));
    },
    [onScan, history],
  );

  const stop = useCallback(() => {
    controls.current?.stop();
    controls.current = null;
    setCamera((c) => (c === "denied" ? c : "off"));
  }, []);

  const start = useCallback(async () => {
    if (!video.current) return;
    setCamera("starting");
    try {
      const { BrowserQRCodeReader } = await import("@zxing/browser");
      const reader = new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 150 });
      controls.current = await reader.decodeFromConstraints(
        { video: { facingMode: "environment" } },
        video.current,
        (result) => {
          if (result) void handle(result.getText());
        },
      );
      setCamera("on");
    } catch {
      setCamera("denied");
    }
  }, [handle]);

  useEffect(() => {
    if (autoStart) void start();
    return () => controls.current?.stop();
  }, [autoStart, start]);

  const latest = logs[0];

  return (
    <div className={cn("space-y-3", className)}>
      <div className="relative overflow-hidden rounded-[10px] border border-sand bg-ink">
        <video
          ref={video}
          className={cn("aspect-[4/3] w-full object-cover", camera === "on" ? "block" : "hidden")}
          muted
          playsInline
          aria-label="كاميرا المسح"
        />
        {camera !== "on" ? (
          <div className="flex aspect-[4/3] max-h-56 w-full flex-col items-center justify-center gap-3 bg-band px-4 text-center">
            {camera === "denied" ? (
              <p className="text-ink-2">الكاميرا مش متاحة أو مرفوضة — اكتب السيريال تحت، أو اسمح للكاميرا من إعدادات المتصفح.</p>
            ) : (
              <p className="text-ink-2">وجّه الكاميرا على الملصق، أو اكتب السيريال تحت.</p>
            )}
            <Button variant="primary" onClick={start} disabled={camera === "starting"}>
              <Camera className="size-5" aria-hidden />
              {camera === "starting" ? "بتفتح..." : "افتح الكاميرا"}
            </Button>
          </div>
        ) : (
          <>
            <div className="pointer-events-none absolute inset-8 rounded-[10px] border-2 border-cream/80" aria-hidden />
            <Button variant="secondary" size="sm" className="absolute bottom-3 start-3" onClick={stop}>
              <CameraOff className="size-4" aria-hidden />
              اقفل الكاميرا
            </Button>
          </>
        )}
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = manual;
          setManual("");
          last.current = { code: "", at: 0 };
          void handle(v);
        }}
      >
        <label htmlFor="manual-scan" className="sr-only">
          السيريال يدوي
        </label>
        <div className="relative flex-1">
          <Keyboard className="pointer-events-none absolute top-1/2 start-3 size-5 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input
            id="manual-scan"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder={placeholder}
            dir="ltr"
            inputMode="text"
            autoComplete="off"
            className="ps-10 text-start font-mono"
          />
        </div>
        <Button type="submit" disabled={!manual.trim() || working}>
          {working ? "لحظة..." : "سجّل"}
        </Button>
      </form>

      <div aria-live="assertive" role="status" className="min-h-[3.25rem]">
        {latest ? (
          <div
            className={cn(
              "rounded-[10px] px-4 py-3 font-bold",
              latest.ok ? "bg-success-tint text-success" : "bg-danger-tint text-danger",
            )}
          >
            <p>{latest.message}</p>
            {latest.detail ? <p className="text-[15px] font-medium">{latest.detail}</p> : null}
          </div>
        ) : null}
      </div>

      {logs.length > 1 ? (
        <div>
          <p className="mb-1 text-[15px] text-ink-2">آخر المسحات</p>
          <ul className="space-y-1">
            {logs.slice(1).map((l) => (
              <li key={l.at} className="flex items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2 text-[15px]">
                <span className={l.ok ? "text-ink" : "text-danger"}>{l.message}</span>
                <bdi dir="ltr" className="font-mono text-ink-3">
                  {l.code.length > 18 ? `${l.code.slice(0, 16)}…` : l.code}
                </bdi>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
