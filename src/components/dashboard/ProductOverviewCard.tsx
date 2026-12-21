"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";

export function ProductOverviewCard({ title, hidden = false, className, variant = "card", children }: {
  title: string; hidden?: boolean; className?: string; variant?: "card" | "plain"; children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(!hidden);
  const contentId = useId();
  const Heading = variant === "card" ? "h2" : "h3";
  return <section aria-label={title} className={cn("min-w-0 self-start", variant === "card" ? "rounded-xl border border-mint/80 bg-white p-5 shadow-panel" : "mt-3", className)}>
    <Heading className={cn("text-balance font-bold text-ink", variant === "card" && "text-lg")}>
      <button type="button" aria-expanded={expanded} aria-controls={contentId}
        onClick={() => setExpanded(current => !current)}
        className="focus-ring flex min-h-10 w-full items-center justify-between gap-3 rounded-md text-left">
        <span>{title} {hidden && <span className="text-xs font-normal text-ink/55">ซ่อนในสาขา</span>}</span>
        <span className="inline-flex shrink-0 items-center gap-1 text-sm font-normal text-ink/60">
          {expanded ? "พับ" : "ขยาย"}<ChevronDown aria-hidden="true" size={18} className={cn(expanded && "rotate-180")} />
        </span>
      </button>
    </Heading>
    <div id={contentId} hidden={!expanded} className="mt-4">{children}</div>
  </section>;
}
