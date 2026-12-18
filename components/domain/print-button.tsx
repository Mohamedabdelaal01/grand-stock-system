"use client";

import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";

/** "نزّل PDF": the browser's print sheet, where "Save as PDF" keeps the page exactly as it looks. */
export function PrintButton({ label = "نزّل PDF" }: { label?: string }) {
  return (
    <Button type="button" size="sm" onClick={() => window.print()} data-testid="report-pdf">
      <FileText aria-hidden /> {label}
    </Button>
  );
}
