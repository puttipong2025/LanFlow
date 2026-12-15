import { Check } from "lucide-react";
import { cn } from "@/lib/cn";

export function BranchSettingButton({ label, branchName, enabled, open, disabled, onClick, statusText, title, segments }: {
  label: string;
  branchName: string;
  enabled: boolean;
  open: boolean;
  disabled?: boolean;
  onClick: () => void;
  statusText?: string;
  title?: string;
  segments?: Array<{ label: string; enabled: boolean }>;
}) {
  const status = statusText ?? (enabled ? "เปิดใช้งาน" : "ปิดใช้งาน");
  return <button type="button" disabled={disabled} onClick={onClick} title={title}
    aria-label={`${label} ${branchName} · ${status}`} aria-haspopup="dialog" aria-expanded={open}
    className={cn("focus-ring me-2 mt-2 inline-flex min-h-11 max-w-full flex-col items-start gap-1 rounded-md border px-3 py-2 text-left text-sm font-semibold disabled:opacity-50",
      segments && "me-0 w-full",
      enabled && !segments ? "border-leaf bg-leaf text-white" : "border-black/15 bg-white text-ink")}>
    <span>{label}</span>
    {segments ? <span aria-hidden="true" className="grid w-full grid-cols-3 gap-1">
      {segments.map(segment => <span key={segment.label}
        className={cn("inline-flex min-h-8 items-center justify-center gap-1 rounded border px-2 py-1 text-xs",
          segment.enabled ? "border-leaf bg-leaf text-white" : "border-black/15 bg-white text-ink/65")}>
        {segment.enabled && <Check className="size-3 shrink-0" />}{segment.label}
      </span>)}
    </span> : <span className={cn("inline-flex items-center gap-1 text-xs", !enabled && "text-ink/65")}>
      {enabled && <Check aria-hidden="true" className="size-4 shrink-0" />}{status}
    </span>}
  </button>;
}
