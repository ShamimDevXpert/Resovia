"use client";
import { Button } from "@resovia/ui";
import { Printer } from "lucide-react";

/** Opens the browser's print dialog; "Save as PDF" there gives the PDF. */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button onClick={() => window.print()} className="print:hidden" data-testid="print">
      <Printer className="size-4" aria-hidden /> {label}
    </Button>
  );
}
