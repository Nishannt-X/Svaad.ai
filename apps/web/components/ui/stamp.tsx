"use client";
import { Check, Eye, Hand, CircleDashed } from "lucide-react";
import type { Provenance } from "@svaad/contracts";
import { provenanceHelp, provenanceLabel } from "@/lib/model";
import { useApp } from "@/lib/app";

const icons = { said: Check, seen: Eye, estimated: Hand, missing: CircleDashed };

/**
 * Provenance stamp. Every quantity in the app carries one: said, seen,
 * estimated (andaaz) or missing. The label is always visible text.
 */
export function Stamp({ p, className = "" }: { p: Provenance; className?: string }) {
  const { b } = useApp();
  const Icon = icons[p];
  return (
    <span className={`stamp ${p} ${className}`} title={b(provenanceHelp[p])}>
      <Icon aria-hidden strokeWidth={2.4} />
      {b(provenanceLabel[p])}
    </span>
  );
}
