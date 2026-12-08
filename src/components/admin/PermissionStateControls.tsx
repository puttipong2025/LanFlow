import { cn } from "@/lib/cn";
import type { Profile } from "@/types";

export type PermissionActions = {
  onToggleRole: (id: string, role: string) => void;
  onToggleStatus: (id: string, active: boolean) => void;
  onToggleSystemManager: (id: string, enabled: boolean) => void;
  onToggleMoneyTransfer: (id: string, enabled: boolean) => void;
  onToggleTimePayroll: (id: string, enabled: boolean) => void;
  onToggleRubberExports: (id: string, enabled: boolean) => void;
  onToggleMasterData: (id: string, enabled: boolean) => void;
  onToggleRubberApprovals: (id: string, enabled: boolean) => void;
};

export function PermissionStateControls({ user, updating, canManageSystem, canManagePermissions, ...actions }: PermissionActions & {
  user: Profile; updating: boolean; canManageSystem: boolean; canManagePermissions: boolean;
}) {
  const buttonClass = "focus-ring h-10 rounded-md border border-black/15 px-3 text-sm font-semibold disabled:cursor-wait disabled:opacity-50";
  if (!user.isActive) return <div className="space-y-2" aria-busy={updating}>
    {canManageSystem && <button type="button" disabled={updating} onClick={() => actions.onToggleStatus(user.id, false)} className={buttonClass}>กู้คืนบัญชี</button>}
    <p role="status" className="text-pretty text-sm text-ink/60">บัญชีถูกระงับ บทบาทและสิทธิ์ทั้งหมดจึงเป็นแบบอ่านอย่างเดียว</p>
  </div>;

  const isAdmin = user.role === "admin";
  const automatic = isAdmin && user.canAccessSystemManager === true;
  const capabilities = [
    { label: "จัดการลูกค้าและขนส่ง/พนักงาน", enabled: user.canManageMasterData, toggle: actions.onToggleMasterData },
    { label: "โอนเงิน", enabled: user.canAccessMoneyTransfer, toggle: actions.onToggleMoneyTransfer },
    { label: "เวลา/เงินเดือน", enabled: user.canManageTimePayroll, toggle: actions.onToggleTimePayroll },
    { label: "จัดการส่งออกยาง", enabled: user.canManageRubberExports, toggle: actions.onToggleRubberExports },
    { label: "อนุมัติบิลยาง", enabled: user.canApproveRubberBills, toggle: actions.onToggleRubberApprovals },
  ];
  return <div className="space-y-3" aria-busy={updating}>
    <div className="flex flex-wrap gap-2">
      {canManagePermissions && <button type="button" disabled={updating} onClick={() => actions.onToggleRole(user.id, user.role)} className={buttonClass}>{isAdmin ? "ลดเป็น User" : "ตั้งเป็น Admin"}</button>}
      {canManageSystem && <button type="button" disabled={updating} onClick={() => actions.onToggleStatus(user.id, true)} className={cn(buttonClass, "border-rose-200 text-rose-700")}>ระงับบัญชี</button>}
      {isAdmin && canManagePermissions && <button type="button" disabled={updating} onClick={() => actions.onToggleSystemManager(user.id, automatic)} className={buttonClass}>{automatic ? "ปิด System Manager" : "เปิด System Manager"}</button>}
      {isAdmin && canManageSystem && !automatic && capabilities.map(({ label, enabled, toggle }) =>
        <button key={label} type="button" disabled={updating} onClick={() => toggle(user.id, enabled === true)} className={buttonClass}>
          {enabled ? "ปิด" : "เปิด"}สิทธิ์{label}
        </button>)}
    </div>
    {!isAdmin && <div className="rounded-md border border-black/10 bg-field p-3">
      <p className="font-semibold text-ink">System Manager · โอนเงิน · เวลา/เงินเดือน · ส่งออกยาง · อนุมัติบิลยาง</p>
      <p role="status" className="text-pretty text-sm text-ink/60">ต้องตั้งเป็น Admin ก่อน</p>
    </div>}
    {automatic && <p role="status" className="text-pretty rounded-md border border-black/10 bg-field p-3 text-sm text-ink/60">โอนเงิน เวลา/เงินเดือน ส่งออกยาง อนุมัติบิลยาง และจัดการลูกค้า/ขนส่งรวมอัตโนมัติในสิทธิ์ System Manager</p>}
    {isAdmin && !automatic && user.canApproveRubberBills && <p role="status" className="text-pretty text-sm text-ink/60">อนุมัติบิลยางได้เฉพาะสาขาที่ได้รับมอบหมาย</p>}
  </div>;
}
