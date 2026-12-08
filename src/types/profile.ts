import type { AppRole } from "./index";

export type Profile = { smsRequired?: boolean;
  id: string;
  name: string;
  phone: string;
  createdAt?: string;
  role: AppRole;
  isActive: boolean;
  locationIds: string[];
  primaryLocationId?: string | null;
  canAccessSystemManager?: boolean;
  canAccessMoneyTransfer?: boolean;
  canManageTimePayroll?: boolean;
  canManageRubberExports?: boolean;
  canApproveRubberBills?: boolean;
  canManageMasterData?: boolean;
};
