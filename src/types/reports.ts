export type ReportHeader = {
  id: string;
  reportNo: string;
  locationId: string;
  locationName: string;
  cutoffAt: string;
  createdByName: string;
  createdAt: string;
  itemCount: number;
};

export type ReportSummary = ReportHeader & {
  status: "active";
  isLatestActive: boolean;
  rubberExportLockNo?: string | null;
};

export type ReportLedgerRow = {
  incomeBaht?: number; expenseBaht?: number; incomeKip?: number; expenseKip?: number;
  date: string;
  number: string;
  type: "income" | "expense";
  title: string;
  amount: number;
  isOpeningBalance?: boolean;
};

export type ReportDetails = {
  report: ReportHeader;
  rubberBills: Array<{
    date: string;
    number: string;
    customer: string;
    customerGroup: "trader" | "farmer" | "branch_receipt";
    billType: string;
    productType?: "rubber" | "cassava" | "dried_cassava";
    netWeight: number;
    averagePrice: number;
    rubberValue: number;
    deduction: number;
    net: number;
  }>;
  incomeExpense: ReportLedgerRow[];
  stock: Array<{
    date: string;
    number: string;
    product: string;
    type: string;
    quantity: number;
    amount: number;
  }>;
  stockBalances: Array<{
    product: string;
    quantity: number;
  }>;
  timePayroll: Array<{
    date: string;
    number: string;
    category: string;
    employee: string;
    detail: string;
    quantity: number | null;
    amount: number | null;
  }>;
  bankTransfers: Array<{
    date: string;
    number: string;
    direction: "out" | "in";
    party: string;
    status: string;
    amount: number;
    slipAmount: number;
    fee: number;
    branchPaid: number;
    bundleSlips?: Array<{ amount: number; fee: number }>;
    bundleChildren?: Array<{
      number: string;
      party: string;
      amount: number;
      previousPaid: number;
      outstanding: number;
      allocated: number;
      remaining: number;
      slips: Array<{ amount: number; fee: number }>;
    }>;
  }>;
};
