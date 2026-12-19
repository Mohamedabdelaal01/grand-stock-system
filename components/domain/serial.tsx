"use client";

import { createContext, useContext } from "react";
import { Code } from "@/components/domain/page";

/**
 * Owner 2026-12-19 (DECISIONS 105): the pieces carry no QR labels yet, so nobody sees a serial
 * or scans one. The (app) layout provides the admin switch; every serial on screen goes through
 * <Serial>, which renders nothing while the switch is off.
 */
const LabelsContext = createContext(true);

export function LabelsProvider({ value, children }: { value: boolean; children: React.ReactNode }) {
  return <LabelsContext.Provider value={value}>{children}</LabelsContext.Provider>;
}

/** true while serials and QR labels are in use. */
export function useLabels() {
  return useContext(LabelsContext);
}

/** A unit's serial (U-001234), or nothing while labels are off. `after` adds a trailing space. */
export function Serial({ children, className, after = true }: { children: React.ReactNode; className?: string; after?: boolean }) {
  const labels = useLabels();
  if (!labels) return null;
  return (
    <>
      <Code className={className}>{children}</Code>
      {after ? " " : null}
    </>
  );
}
