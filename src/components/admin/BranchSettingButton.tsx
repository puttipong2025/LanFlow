import { Check } from "lucide-react";
import { cn } from "@/lib/cn";

export function BranchSettingButton({ label, branchName, enabled, open, disabled, onClick }: {
  label: string;
  branchName: string;
  enabled: boolean;
  open: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const status = enabled ? "เปิดใช้งาน" : "ปิดใช้งาน";
  return <button type="button" disabled={disabled} onClick={onClick}
    aria-label={`${label} ${branchName} · ${status}`} aria-haspopup="dialog" aria-expanded={open}
    className={cn("focus-ring me-2 mt-2 inline-flex min-h-11 max-w-full flex-col items-start gap-1 rounded-md border px-3 py-2 text-left text-sm font-semibold disabled:opacity-50",
      enabled ? "border-leaf bg-leaf text-white" : "border-black/15 text-ink")}>
    <span>{label}</span>
    <span className={cn("inline-flex items-center gap-1 text-xs", !enabled && "text-ink/65")}>
      {enabled && <Check aria-hidden="true" className="size-4 shrink-0" />}{status}
    </span>
  </button>;
}
