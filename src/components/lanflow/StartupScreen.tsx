/** Kept mounted across authentication and bootstrap so the drawing plays once. */
export function StartupScreen({ active = true }: { active?: boolean }) {
  return (
    <div
      className={`startup-screen${active ? "" : " startup-screen--leaving"}`}
      role="status"
      aria-live="polite"
      aria-busy={active}
      aria-hidden={!active}
    >
      <div className="startup-screen__brand">
        <div className="startup-screen__emblem" aria-hidden="true">
          <svg viewBox="0 0 80 80" fill="none" className="startup-screen__leaf">
            <path className="startup-screen__outline" pathLength="1" d="M20 50C17 29 34 17 62 17C62 43 50 61 31 59C24 58 20 55 20 50Z" />
            <path className="startup-screen__vein" pathLength="1" d="M15 65L46 34M29 51V37M38 42H51" />
          </svg>
        </div>
        <div className="startup-screen__wordmark">
          <p className="text-balance text-3xl font-semibold text-ink">Lan<span className="text-leaf">Flow</span></p>
          <p className="mt-2 text-pretty text-sm text-ink/60">ระบบจัดการลานสินค้า</p>
        </div>
        <div className="startup-screen__status">
          <span className="startup-screen__dots" aria-hidden="true"><i /><i /><i /></span>
          <p className="text-pretty text-sm text-ink/65">กำลังเตรียมพร้อม</p>
        </div>
      </div>
    </div>
  );
}
