export type RubberExportPaymentState = {
  contract_version: 1;
  payment_status: "none" | "pending" | "paid";
  revision: number;
  paid_at: string | null;
  paid_by_name: string | null;
};

export type RubberExportPaymentRow = {
  product_type?: "rubber" | "cassava" | "dried_cassava";
  export_id: string;
  location_id: string;
  export_no: string;
  work_total: number;
  revision: number;
  pending_at: string;
};
export type RubberExportCancelRequest = {
  id: string;
  export_id: string;
  location_id: string;
  export_no: string;
  amount: number;
  payment_revision: number;
  created_at: string;
  requested_by_name: string;
};
export type RubberExportPaymentWorkspace = {
  rows: RubberExportPaymentRow[];
  total: number;
  requests: RubberExportCancelRequest[];
  canApprove: boolean;
};
export type RubberExportWorkDetails = {
  productType?: "rubber" | "cassava" | "dried_cassava";
  id: string;
  exportNo: string;
  locationId: string;
  locationName: string;
  workRate?: number | null;
  otherOperatingCost: number;
  workTotal?: number | null;
  items: { id: string; billNo: string; customerName: string; netWeight: number; rubberValueAmount: number }[];
};
export type RubberExportPaymentDetail = RubberExportWorkDetails & {
  workTotal: number;
  paymentStatus: "pending" | "paid" | "legacy";
  revision: number;
  paidAt: string | null;
  paidByName: string | null;
  cancelRequestId: string | null;
  reportLockNo: string | null;
};
