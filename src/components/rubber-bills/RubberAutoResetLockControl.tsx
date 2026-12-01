import { cn } from "@/lib/cn";

export function RubberAutoResetLockControl({
  checked,
  disabled,
  canEdit,
  label,
  error,
  testId,
  onChange,
  title,
  branches,
  priceAllowance,
  autoResetEnabled,
}: {
  checked: boolean;
  disabled: boolean;
  canEdit: boolean;
  label: string;
  error?: string;
  testId: string;
  onChange: (checked: boolean) => void;
  title: string;
  branches: Array<{ id: string; name: string }>;
  priceAllowance: number;
  autoResetEnabled: boolean;
}) {
  const errorId = `${testId}-error`;
  const titleId = `${testId}-title`;
  return (
    <article aria-labelledby={titleId} className="mt-3 min-w-0 rounded-lg border border-black/10 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h6 id={titleId} className="text-balance text-sm font-semibold text-ink">{title}</h6>
        <span className={cn("rounded-md px-2 py-1 text-xs font-semibold", checked ? "bg-field text-leaf" : "bg-field/60 text-ink/70")}>
          {checked ? "ยกเว้นการรีเซ็ต" : autoResetEnabled ? "รีเซ็ตเมื่อครบ 24 ชั่วโมง" : "พักการรีเซ็ตตามกฎทั้งระบบ"}
        </span>
      </div>
      <p className="mt-3 text-pretty text-xs font-semibold text-ink/60">สาขาที่ใช้กฎนี้ · <span className="tabular-nums">{branches.length}</span> สาขา</p>
      {branches.length ? <ul className="mt-2 flex min-w-0 flex-wrap gap-2" aria-label={`สาขาใน${title}`}>
        {branches.map(branch => <li key={branch.id} className="max-w-full break-words rounded-md bg-field/60 px-2 py-1 text-pretty text-sm text-ink">{branch.name}</li>)}
      </ul> : <p className="mt-2 text-pretty text-sm text-ink/60">ยังไม่มีสาขาที่ใช้ค่านี้ · ตั้งค่าล่วงหน้าได้</p>}
      <p className="mt-3 text-pretty text-sm text-ink/70">ส่วนต่างปัจจุบัน <strong className="tabular-nums text-ink">{priceAllowance.toFixed(2)} บาท/กก.</strong></p>
      <label className="mt-3 flex min-h-11 items-start gap-3 rounded-md bg-field/55 p-3">
        <input
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          checked={checked}
          className="focus-ring mt-0.5 size-5 shrink-0 accent-river disabled:cursor-not-allowed"
          data-testid={testId}
          disabled={disabled}
          type="checkbox"
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="text-pretty text-sm text-ink">
          <span className="block font-semibold">{label}</span>
          <span className="mt-1 block text-xs text-ink/60">ใช้กับทุกสาขาในการ์ดนี้</span>
          {!canEdit && (
            <span className="mt-1 block text-xs text-ink/55">
              เฉพาะ Superadmin เท่านั้นที่เปลี่ยนสถานะนี้ได้
            </span>
          )}
        </span>
      </label>
      {!autoResetEnabled && <p className="mt-2 text-pretty text-xs text-ink/60">กฎรีเซ็ตทั้งระบบปิดอยู่ ข้อยกเว้นนี้จะใช้เมื่อเปิดกฎอีกครั้ง</p>}
      {error && (
        <p id={errorId} role="alert" className="mt-2 text-pretty text-sm text-rose-700">
          {error}
        </p>
      )}
    </article>
  );
}

export function RubberAutoResetToggleControl({
  checked,
  disabled,
  canEdit,
  error,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  canEdit: boolean;
  error: string | null;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="mt-4 border-t border-black/10 pt-4">
      <h5 className="text-balance text-sm font-semibold text-ink">การรีเซ็ตส่วนต่างราคาอัตโนมัติ</h5>
      <p className="mt-2 text-pretty text-sm text-ink/70">สถานะทั้งระบบ: <strong>{checked ? "เปิดใช้งาน" : "ปิดใช้งาน"}</strong></p>
      <label className="mt-3 flex min-h-11 items-start gap-3 rounded-md bg-field/55 p-3">
        <input
          checked={checked}
          className="focus-ring mt-0.5 size-5 shrink-0 accent-river disabled:cursor-not-allowed"
          disabled={disabled}
          type="checkbox"
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>
          <span className="block text-pretty text-sm font-semibold text-ink">
            เปิดรีเซ็ตส่วนต่างราคาเป็น 0 เมื่อครบ 24 ชั่วโมง
          </span>
          <span className="mt-1 block text-pretty text-xs text-ink/55">
            ใช้กับทุกกลุ่มและสาขาที่ยังไม่จัดกลุ่มที่ไม่ได้ยกเว้น นับจากเวลาแก้ไขล่าสุดของแต่ละชุดค่า ระบบตรวจทุก 1 นาที ราคากลางไม่เปลี่ยน
          </span>
          {!canEdit && (
            <span className="mt-1 block text-pretty text-xs text-ink/55">
              เฉพาะ Superadmin เท่านั้นที่เปิดหรือปิดกฎนี้ได้
            </span>
          )}
        </span>
      </label>
      {error && <p role="alert" className="mt-2 text-pretty text-sm text-rose-700">{error}</p>}
    </div>
  );
}
