export function MasterSortButton({ oldest, onChange }: { oldest: boolean; onChange: () => void }) {
  return <button type="button" aria-label="สลับลำดับวันที่สร้างรายชื่อ" aria-pressed={oldest} onClick={onChange}
    className="focus-ring h-10 rounded-lg border border-black/15 bg-white px-3 text-sm font-medium">
    {oldest ? "เก่าสุด → ใหม่สุด" : "ใหม่สุด → เก่าสุด"}
  </button>;
}
