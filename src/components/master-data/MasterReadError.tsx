export function MasterReadError({ hasRows, busy, online, onRetry }: {
  hasRows: boolean; busy: boolean; online: boolean; onRetry: () => void;
}) {
  return <div role="alert" className="space-y-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
    <p className="text-pretty">โหลดรายชื่อไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่</p>
    {hasRows && <p className="text-pretty">ข้อมูลที่แสดงอาจยังไม่ใช่ข้อมูลล่าสุด</p>}
    <button type="button" disabled={!online || busy} onClick={onRetry}
      className="focus-ring h-10 rounded-md border border-rose-300 bg-white px-3 font-semibold disabled:cursor-not-allowed disabled:opacity-50">
      {busy ? "กำลังโหลด…" : "ลองโหลดอีกครั้ง"}
    </button>
  </div>;
}
