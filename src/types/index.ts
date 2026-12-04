import type { RubberBillApprovalOperation, RubberBillApprovalReason } from "./rubber-approval";
import type { MoneyTransferBranchReceiptFields } from "./branch-money-transfer";
import type { MoneyTransferBundleFields } from "./payment-bundle";
export type { BranchMoneyTransferSummary, BranchTransferDeleteRequest, MoneyTransferVirtualStatus } from "./branch-money-transfer";
export type { MoneyTransferBundleSummary } from "./payment-bundle";
export type AppRole = "user" | "admin" | "super_admin";
export type SyncStatus = "pending" | "syncing" | "synced" | "failed" | "conflict";
export type RecordStatus = "active" | "deleted" | "cancelled";
export type QueueOperation = "create" | "update" | "delete";
export type PaymentResponsibility = "สาขานี้จ่าย" | "สาขาใหญ่จ่าย";
export type Location = {
  id: string;
  name: string;
  code: string;
  active: boolean; kipSettings?: import("@/lib/currency/payment").KipSettings; purchaseUi?: import("@/lib/lanflow/purchase-ui").PurchaseUi;
};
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
};
export type AdminUserProfileUpdateRequest = {
  name: string;
  locationIds: string[];
  primaryLocationId: string | null;
};

export type AdminUserProfileUpdateResponse = {
  user: Profile;
  auditId: string;
};

export type AdminPasswordAuditStatus = "pending" | "succeeded" | "failed" | "unknown";

export type AdminPasswordResetRequest = {
  newPassword: string;
  confirmPassword: string;
  requestId: string;
};

export type AdminPasswordResetResponse = {
  success: true;
  auditStatus: Extract<AdminPasswordAuditStatus, "pending" | "succeeded">;
  readablePasswordAvailable: boolean;
};

export type SelfPasswordChangeRequest = {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
};

export type SelfPasswordChangeResponse = {
  success: true;
  readablePasswordAvailable: boolean;
};

export type RubberBill = { currencyPayment?: import("@/lib/currency/payment").CurrencyPayment; canCorrectSyncFailure?: boolean; canRestartDelete?: boolean; canDiscardSyncFailure?: boolean;
  id: string;
  clientTempId: string;
  localBillNo: string;
  serverBillNo?: string; billNumbering?: import("@/lib/rubber-bills/numbering-contract").RubberBillNumbering; numberingRequested?: boolean;
  syncStatus: SyncStatus;
  serverSubmissionAttempted?: boolean;
  idempotencyKey: string;
  locationId: string;
  billNo: string;
  billDate: string;
  customerId?: string | null;
  customerName: string;
  billType: string;
  productType?: import("@/lib/purchase-product").PurchaseProduct;
  deductWeight: number;
  weight: number;
  netWeight: number;
  weighValueTotal: number;
  rubberValue: number;
  price: number;
  deductionTotal: number;
  payableBeforeRounding: number;
  netTotal: number;
  acidPackCount: number;
  configuredPriceSnapshot?: number | null;
  priceAdjustmentTarget?: number;
  approvalState: "not_required" | "approved";
  approvalApprovedByName?: string | null;
  approvalRevisionNo?: number | null;
  weighItems?: Array<{
    id: string;
    label: string;
    inWeight: number;
    outWeight: number;
    netWeight: number;
    price: number;
    total?: number;
  }>;
  acidItems?: Array<{
    id: string;
    name: string;
    stockProductId: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    total?: number;
  }>;
  debtItem?: {
    id: string;
    title: string;
    amount: number;
  };
  debtItems?: Array<{
    id: string;
    title: string;
    amount: number;
  }>;
  createdByUserId: string;
  createdByName: string;
  createdByPhone: string;
  clientCreatedAt: string;
  serverCreatedAt?: string;
  clientRecordedAt: string;
  serverReceivedAt?: string;
  revisionNo: number;
  recordStatus: RecordStatus;
  deletedAt?: string;
  deletedByName?: string;
  deletedByPhone?: string;
  syncErrorMessage?: string;
  reportLockNo?: string | null;
  transferLockId?: string | null;
  operationalSortAt?: string;
  sourceRubberExportId?: string | null;
  sourceExportNo?: string | null;
  receivedAt?: string | null;
  receivedAgeHours?: number | null;
  receivedAgeIsEstimated?: boolean | null;
  approvalPending?: boolean;
  approvalRequestId?: string;
  approvalOperation?: RubberBillApprovalOperation;
  approvalReasons?: RubberBillApprovalReason[];
  approvalRequestedByName?: string;
  approvalProposedSummary?: {
    customerName: string;
    billDate: string;
    billType: string;
    netWeight: number;
    averagePrice: number;
    netRubberValue: number;
    deductionTotal: number;
    netTotal: number;
  };
  inputMethod?: "manual" | "ocr";
  /** Opaque pending-create field; never render or persist outside the sync event. */
  ocrUploadId?: string;
  hasOcrSourceImage?: boolean;
};

export type BranchRubberReceiptCandidate = {
  sourceRubberExportId: string;
  sourceExportNo: string;
  sourceLocationName: string;
  verifiedAt: string;
  currentWeight: number;
  rubberValue: number;
  receivedAgeHours: number;
  ageIsEstimated: boolean;
  isSameLocation: boolean;
};

export type BranchRubberReceiptResult = {
  status: "received";
  billId: string;
  billNo: string;
  sourceExportId: string;
  sourceExportNo: string;
  receivedAt: string;
  receivedAgeHours: number;
};

export type {
  EffectiveRubberApprovalSettings,
  RubberApprovalGroup,
  RubberBillApprovalOperation,
  RubberBillApprovalReason,
  RubberCentralPriceSetting,
  RubberMaxPriceAllowanceConflict,
  RubberMaxPriceAllowanceSetting,
  RubberUngroupedDefaults,
} from "./rubber-approval";

export type RubberWeightAlertGroup = {
  id: string;
  locationIds: string[];
  thresholdKg: number;
};

export type IncomeBillOption = "รายรับ" | "บิลขาย";
export type ExpenseBillOption = "ค่าใช้จ่าย";

export type IncomeSaleItem = {
  id: string;
  name: string;
  stockProductId?: string | null;
  isActive: boolean;
  createdByName?: string | null;
  createdByPhone?: string | null;
  createdAt: string;
};

export type AcidProduct = {
  id: string;
  name: string;
  unit: string;
  isActive: boolean;
  createdByName?: string | null;
  createdByPhone?: string | null;
  createdAt: string;
};

export type StockProductApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";
export type StockProductApprovalRequestType = "create_product" | "delete_product";

export type StockProductApprovalRequest = {
  id: string;
  requestStatus: StockProductApprovalStatus;
  requestType: StockProductApprovalRequestType;
  productId?: string | null;
  productName: string;
  unit?: string | null;
  createSaleItem?: boolean | null;
  requestedByName: string;
  requestedByPhone: string;
  decidedByName?: string | null;
  decidedByPhone?: string | null;
  decidedAt?: string | null;
  decisionComment?: string | null;
  createdAt: string;
};

export type StockEntryApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";

export type StockEntryApprovalRequest = {
  id: string;
  requestStatus: StockEntryApprovalStatus;
  requestType: "delete_stock_entry";
  stockEntryId: string;
  transferBillNo?: string | null;
  txType: "receive" | "transfer_out";
  productId: string;
  productName: string;
  quantity: number;
  locationId: string;
  locationName: string;
  targetLocationId?: string | null;
  targetLocationName?: string | null;
  requestedByName: string;
  requestedByPhone: string;
  decidedByName?: string | null;
  decidedByPhone?: string | null;
  decidedAt?: string | null;
  decisionComment?: string | null;
  createdAt: string;
};

export type IncomeExpenseApprovalAppliesTo = "income" | "expense" | "both";
export type IncomeExpenseApprovalMatchMode = "contains" | "exact";
export type IncomeExpenseApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";
export type IncomeExpenseApprovalReason = "keyword" | "amount_threshold" | "non_current_date" | "currency_correction";

export type IncomeExpenseApprovalSettings = {
  appliesTo: IncomeExpenseApprovalAppliesTo;
  approvalMinAmount?: number | null;
  cashTransferDeleteRequiresApproval: boolean;
  nonCurrentDateRequiresApproval: boolean;
  updatedByName?: string | null;
  updatedByPhone?: string | null;
};

export type IncomeExpenseApprovalKeyword = {
  id: string;
  keyword: string;
  matchMode: IncomeExpenseApprovalMatchMode;
  appliesTo: IncomeExpenseApprovalAppliesTo;
  isActive: boolean;
  approvalMinAmount?: number | null;
};

export type IncomeExpenseApprovalRequest = {
  id: string; billNumber?: string;
  requestStatus: IncomeExpenseApprovalStatus;
  requestedOperation: QueueOperation;
  matchedKeyword?: string | null;
  matchedReasons: IncomeExpenseApprovalReason[];
  locationId: string;
  txType: "income" | "expense";
  title: string;
  cost: number;
  saleLines?: IncomeExpenseSaleLine[];
  requestedByName: string;
  requestedByPhone: string;
  decidedByName?: string | null;
  decidedByPhone?: string | null;
  createdAt: string;
};

export type IncomeExpenseSaleLine = {
  id?: string;
  incomeSaleItemId: string;
  stockProductId: string;
  title: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  sequenceNo: number;
};

export type IncomeExpense = { currencyPayment?: import("@/lib/currency/payment").CurrencyPayment; billNumbering?: import("@/lib/income-expense/numbering-contract").IncomeExpenseNumbering;
  id: string;
  clientTempId: string;
  localBillNo: string;
  serverBillNo?: string;
  syncStatus: SyncStatus;
  serverSubmissionAttempted?: boolean;
  idempotencyKey: string;
  locationId: string;
  type: "income" | "expense";
  number: string;
  txDate: string;
  title: string;
  cost: number;
  billOption: IncomeBillOption | ExpenseBillOption;
  unit?: string;
  price?: number;
  saleLineCount?: number;
  saleLines?: IncomeExpenseSaleLine[];
  createdByUserId: string;
  createdByName: string;
  createdByPhone: string;
  clientCreatedAt: string;
  serverCreatedAt?: string;
  clientRecordedAt: string;
  serverReceivedAt?: string;
  revisionNo: number;
  recordStatus: RecordStatus;
  deletedAt?: string;
  deletedByName?: string;
  deletedByPhone?: string;
  syncErrorMessage?: string;
  productType?: import("@/lib/purchase-product").PurchaseProduct;
  cashEffects?: { incomeBaht: number; expenseBaht: number; incomeKip: number; expenseKip: number }; relationSourceType?: "money_transfer" | "rubber_bill_daily" | "rubber_export" | "time_tracking_withdrawal" | "time_tracking_withdrawal_adjustment" | "payroll_slip";
  relationSourceId?: string;
  relationSourceLocationId?: string;
  relationSourceDate?: string;
  relationLockReason?: string;
  relationLabel?: string;
  reportLockNo?: string | null;
  approvalPending?: boolean;
  approvalRequestId?: string;
  approvalRequestType?: "income_expense" | "cash_transfer_delete";
  approvalOperation?: QueueOperation;
  approvalReasons?: IncomeExpenseApprovalReason[];
};

export type AcidStockSourceType = "stock_entry" | "income_sale" | "rubber_bill_acid" | "rubber_bill_stock_deduction";

export type AcidStockBalance = {
  productId: string;
  name: string;
  unit: string;
  balance: number;
};

export type AcidStockMovement = {
  movementId: string;
  sourceType: AcidStockSourceType;
  sourceLabel: string;
  sourceId: string;
  sourceLineId?: string | null;
  txDate: string;
  locationId: string;
  productId: string;
  productName: string;
  quantityDelta: number;
  amount: number;
  displayBillNo: string;
  txType: string;
  createdByUserId?: string | null;
  createdByName?: string | null;
  createdByPhone?: string | null;
  createdAt: string;
  relationLockReason?: string | null;
  reportLockNo?: string | null;
};

export type CustomerContact = {
  id: string;
  phone: string;
};

export type CustomerBankAccount = {
  id: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  isPrimary: boolean;
};

export type CustomerFarm = {
  id: string;
  ownerName: string;
  address: string;
  cardNumber: string;
};

export type Customer = {
  id: string;
  clientTempId?: string;
  legacyRecId?: string;
  legacyMemberId?: string;
  class: PaymentResponsibility;
  mainName: string;
  fscStatus?: string;
  startingPointsDate?: string;
  defaultLocationId?: string;
  createdByUserId?: string;
  createdByName?: string;
  createdByPhone?: string;
  createdAt?: string;
  updatedAt?: string;
  syncStatus?: SyncStatus;
  idempotencyKey?: string;
  revisionNo?: number;
  recordStatus?: RecordStatus;
  contacts?: CustomerContact[];
  bankAccounts?: CustomerBankAccount[];
  farms?: CustomerFarm[];
};

export type TransportStaffPlate = {
  id: string;
  plateNumber: string;
};

export type MoneyTransferSlip = {
  id: string;
  inputMethod: 'manual' | 'ocr' | null;
  amount: number;
  referenceNumber: string | null;
  fee: number;
  senderName: string | null;
  receiverName: string | null;
  transactionDate: string | null;
  slipImageUrl: string | null;
  sortOrder: number;
};

export type MoneyTransferItem = {
  productType?: "rubber" | "cassava" | "dried_cassava";
  id: string;
  sourceType: 'rubber_bill';
  sourceId: string;
  customerName: string | null;
  amount: number;
  netWeightAfterDeduction?: number | null;
  deductedAmount?: number | null;
  netPayableAmount?: number | null;
  sourceNumber?: string | null;
  sourceDate?: string | null;
  averagePrice?: number | null;
  rubberValue?: number | null;
};
export interface MoneyTransfer extends MoneyTransferBranchReceiptFields, MoneyTransferBundleFields {
  id: string;
  clientTempId?: string;
  idempotencyKey?: string;
  locationId: string;
  customerId: string | null;
  customerName: string | null;
  accountNumber: string | null;
  accountName: string | null;
  bankName: string | null;
  netAmountToPay: number;
  transferType: 'customer' | 'transport' | 'branch' | 'rubber_export_work' | 'time_payroll';
  rubberExportId?: string | null;
  rubberExportNo?: string | null;
  timePayrollEmployeeName?: string | null;
  timePayrollSourceLabel?: string | null;
  transportCost?: number;
  transportStaffId?: string | null;
  transportStaffName?: string | null;
  targetLocationId?: string | null;
  targetLocationName?: string | null;
  transferStatus: 'pending' | 'paid' | 'partial' | 'overpaid' | 'branch_and_transfer' | 'advance_payment' | 'cancelled';
  branchPaidAmount?: number;
  syncStatus?: SyncStatus;
  recordStatus?: RecordStatus;
  revisionNo?: number;
  createdByUserId?: string;
  createdByName?: string;
  createdByPhone?: string;
  createdAt?: string;
  updatedAt?: string;
  slips?: MoneyTransferSlip[];
  items?: MoneyTransferItem[];
  reportLockNo?: string | null;
  paidAmount?: number;
  sourceCount?: number;
  slipCount?: number;
  bundleChildren?: MoneyTransfer[];
}

export type CashDenominationCounts = {
  coin1: number;
  coin2: number;
  coin5: number;
  coin10: number;
  banknote20: number;
  banknote50: number;
  banknote100: number;
  banknote500: number;
  banknote1000: number;
};

export type CashBranchTransferStatus = "pending_receipt" | "received";

export type CashBranchTransferSummary = {
  id: string;
  locationId: string;
  sourceLocationName: string | null;
  targetLocationId: string;
  targetLocationName: string | null;
  createdByUserId?: string | null;
  createdByName: string;
  createdByPhone: string;
  sentTotal: number;
  status: "pending_receipt";
  note: string | null;
  sentAt: string;
  reportLockNo?: string | null;
};

export type CashBranchTransfer = {
  id: string;
  locationId: string;
  targetLocationId: string;
  targetLocationName: string | null;
  createdByName: string;
  createdByPhone: string;
  createdByUserId?: string | null;
  sent: CashDenominationCounts;
  received: CashDenominationCounts | null;
  sentTotal: number;
  receivedTotal: number | null;
  differenceTotal: number | null;
  status: CashBranchTransferStatus;
  note: string | null;
  sentAt: string;
  receivedAt: string | null;
  receivedByName: string | null;
  receivedByPhone: string | null;
  reportLockNo?: string | null;
};

export type CashTransferDeleteRequest = {
  id: string;
  sourceLocationId: string;
  sourceLocationName: string;
  targetLocationName: string;
  transferDisplayNo: string;
  sentTotal: number;
  receivedTotal: number;
  differenceTotal: number;
  requestStatus: "pending" | "approved" | "rejected";
  requestedByName: string;
  requestedByPhone: string;
  decidedByName: string | null;
  decidedByPhone: string | null;
  createdAt: string;
};

export type TransportStaff = {
  id: string;
  clientTempId?: string;
  legacyRecId?: string;
  legacyMemberId?: string;
  mainName: string;
  defaultLocationId?: string;
  createdByUserId?: string;
  createdByName?: string;
  createdByPhone?: string;
  createdAt?: string;
  updatedAt?: string;
  syncStatus?: SyncStatus;
  idempotencyKey?: string;
  revisionNo?: number;
  recordStatus?: RecordStatus;
  contacts?: CustomerContact[];
  bankAccounts?: CustomerBankAccount[];
  plates?: TransportStaffPlate[];
};
