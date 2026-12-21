import { expect, test } from "@playwright/test";

import {
  derivePaymentAmounts,
  deriveRecommendedPaymentAmounts,
  parseCanonicalPaymentAmount,
  parsePaymentAllocationInput,
  resolveDefaultPaymentLocationId,
  type PaymentAllocationInput,
} from "@/lib/time-tracking/payment-allocation";
import { mapTimePayrollPaymentRpcError } from "@/lib/server/time-payroll-payment-errors";
import {
  createTimePayrollSlip,
  createTimePayrollTransaction,
  decideTimePayrollPayment,
  isValidPayrollSlipCreationPayment,
} from "@/lib/server/time-payroll-payment-mutations";
import { paymentAllocationSourceLabel } from "@/lib/time-tracking/payment-label";

function rpcRecorder() {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    client: {
      rpc(name: string, args: Record<string, unknown>) {
        calls.push({ name, args });
        return Promise.resolve({ data: null, error: null });
      },
    },
  };
}

test.describe("time/payroll payment allocation contract", () => {
  test("derives branch-only, transfer-only, and split amounts without storing duplicate totals", () => {
    expect(derivePaymentAmounts(500, 0)).toEqual({ transferAmount: 0, branchPaidAmount: 500 });
    expect(derivePaymentAmounts(500, 500)).toEqual({ transferAmount: 500, branchPaidAmount: 0 });
    expect(derivePaymentAmounts(500, 125.5)).toEqual({ transferAmount: 125.5, branchPaidAmount: 374.5 });
  });

  test("parses only canonical payment amounts", () => {
    expect(parseCanonicalPaymentAmount("0")).toBe(0);
    expect(parseCanonicalPaymentAmount("125.50")).toBe(125.5);
    expect(parseCanonicalPaymentAmount(125.5)).toBe(125.5);
    expect(parseCanonicalPaymentAmount("1e2")).toBeNull();
    expect(parseCanonicalPaymentAmount("01")).toBeNull();
    expect(parseCanonicalPaymentAmount("1.001")).toBeNull();
    expect(parseCanonicalPaymentAmount(null)).toBeNull();
  });

  test("derives a transfer recommendation from the branch net cash flow", () => {
    expect(deriveRecommendedPaymentAmounts(500, 125.5)).toEqual({
      transferAmount: 374.5,
      branchPaidAmount: 125.5,
    });
    expect(deriveRecommendedPaymentAmounts(500, 500)).toEqual({
      transferAmount: 0,
      branchPaidAmount: 500,
    });
    expect(deriveRecommendedPaymentAmounts(500, 900)).toEqual({
      transferAmount: 0,
      branchPaidAmount: 500,
    });
    expect(deriveRecommendedPaymentAmounts(500, 0)).toEqual({
      transferAmount: 500,
      branchPaidAmount: 0,
    });
    expect(deriveRecommendedPaymentAmounts(500, -200)).toEqual({
      transferAmount: 500,
      branchPaidAmount: 0,
    });
    expect(deriveRecommendedPaymentAmounts(500.55, 100.111)).toEqual({
      transferAmount: 400.44,
      branchPaidAmount: 100.11,
    });
    expect(deriveRecommendedPaymentAmounts(500, Number.NaN)).toEqual({
      transferAmount: 500,
      branchPaidAmount: 0,
    });
    expect(deriveRecommendedPaymentAmounts(500, undefined)).toEqual({
      transferAmount: 500,
      branchPaidAmount: 0,
    });
    expect(deriveRecommendedPaymentAmounts(500, "300" as never)).toEqual({
      transferAmount: 500,
      branchPaidAmount: 0,
    });
  });

  test("uses the primary payment location only when it remains in the allowed options", () => {
    const allowed = ["71000000-0000-4000-8000-000000000001"];
    expect(resolveDefaultPaymentLocationId(allowed, allowed[0])).toBe(allowed[0]);
    expect(resolveDefaultPaymentLocationId(allowed, "71000000-0000-4000-8000-000000000002")).toBe("");
    expect(resolveDefaultPaymentLocationId(allowed, null)).toBe("");
  });

  test("accepts canonical split and outside-system payloads", () => {
    expect(parsePaymentAllocationInput({
      channel: "branch_and_transfer",
      expenseLocationId: "71000000-0000-4000-8000-000000000001",
      transferAmount: "125.50",
      expectedSourceAmount: 500,
    }, 500)).toEqual({
      contractVersion: 1,
      channel: "branch_and_transfer",
      expenseLocationId: "71000000-0000-4000-8000-000000000001",
      transferAmount: 125.5,
      expectedSourceAmount: 500,
      branchPaidAmount: 374.5,
    });
    expect(parsePaymentAllocationInput({
      channel: "outside_system",
      expenseLocationId: null,
      transferAmount: null,
      expectedSourceAmount: 500,
    }, 500)).toEqual({
      contractVersion: 1,
      channel: "outside_system",
      expenseLocationId: null,
      transferAmount: 0,
      expectedSourceAmount: 500,
      branchPaidAmount: 0,
    });
  });

  for (const input of ([
    { channel: "branch_and_transfer", expenseLocationId: null, transferAmount: "1", expectedSourceAmount: 500 },
    { channel: "branch_and_transfer", expenseLocationId: "71000000-0000-4000-8000-000000000001", transferAmount: "-1", expectedSourceAmount: 500 },
    { channel: "branch_and_transfer", expenseLocationId: "71000000-0000-4000-8000-000000000001", transferAmount: "500.01", expectedSourceAmount: 500 },
    { channel: "branch_and_transfer", expenseLocationId: "71000000-0000-4000-8000-000000000001", transferAmount: "1.001", expectedSourceAmount: 500 },
    { channel: "outside_system", expenseLocationId: "71000000-0000-4000-8000-000000000001", transferAmount: null, expectedSourceAmount: 500 },
    { channel: "outside_system", expenseLocationId: null, transferAmount: "1", expectedSourceAmount: 500 },
    { channel: "outside_system", expenseLocationId: null, transferAmount: null, expectedSourceAmount: 499 },
  ] satisfies PaymentAllocationInput[])) {
    test(`rejects invalid or stale payload ${JSON.stringify(input)}`, () => {
      expect(() => parsePaymentAllocationInput(input, 500)).toThrow();
    });
  }

  test("labels canonical source outcomes", () => {
    expect(paymentAllocationSourceLabel({ channel: "branch_and_transfer", transferAmount: 0, sourceAmount: 500, locationName: "สาขา A" })).toBe("สาขาจ่ายทั้งหมด 500.00 บาท — สาขา A");
    expect(paymentAllocationSourceLabel({ channel: "branch_and_transfer", transferAmount: 500, sourceAmount: 500, locationName: "สาขา A" })).toBe("โอนเงินทั้งหมด 500.00 บาท");
    expect(paymentAllocationSourceLabel({ channel: "branch_and_transfer", transferAmount: 125, sourceAmount: 500, locationName: "สาขา A" })).toBe("โอน 125.00 บาท + สาขา A จ่ายส่วนต่าง 375.00 บาท");
  });

  test("maps payment RPC failures to actionable route responses", () => {
    expect(mapTimePayrollPaymentRpcError("PAYMENT_TRANSFER_HAS_SLIPS")).toEqual({
      status: 409,
      message: "รายการโอนมีสลิปแล้ว จึงเปลี่ยนวิธีจ่ายไม่ได้",
    });
    expect(mapTimePayrollPaymentRpcError("PAYMENT_BRANCH_DENIED")).toEqual({
      status: 403,
      message: "คุณไม่มีสิทธิ์ใช้สาขาที่เลือกสำหรับวิธีจ่ายนี้",
    });
    expect(mapTimePayrollPaymentRpcError("PAYMENT_SOURCE_NOT_FOUND")).toEqual({
      status: 404,
      message: "ไม่พบรายการเวลาและเงินเดือนต้นทาง",
    });
    expect(mapTimePayrollPaymentRpcError("PAYMENT_USE_ALLOCATION_API")).toEqual({
      status: 409,
      message: "วิธีจ่ายของรายการนี้เปลี่ยนแล้ว กรุณารีเฟรชและเลือกวิธีจ่ายใหม่",
    });
    expect(mapTimePayrollPaymentRpcError("PAYMENT_REQUIRED")).toEqual({
      status: 400,
      message: "กรุณาเลือกวิธีจ่ายก่อนอนุมัติรายการ",
    });
    expect(mapTimePayrollPaymentRpcError("PAYMENT_AMOUNT_CHANGED")).toEqual({
      status: 409,
      message: "ยอดรายการเปลี่ยนแล้ว กรุณารีเฟรชและเลือกวิธีจ่ายใหม่",
    });
    expect(mapTimePayrollPaymentRpcError("PAYMENT_INVALID_SPLIT")).toEqual({
      status: 400,
      message: "ยอดโอนต้องอยู่ระหว่าง 0 ถึงยอดรายการ และมีทศนิยมไม่เกิน 2 ตำแหน่ง",
    });
    expect(mapTimePayrollPaymentRpcError("unrelated database error")).toBeNull();
  });

  test("never falls back to legacy RPCs for payment-bearing source creation", async () => {
    const debt = rpcRecorder();
    await createTimePayrollTransaction(debt.client as never, "CREATE_DEBT", {
      user_id: "72000000-0000-4000-8000-000000000002",
      amount: 500,
      effective_date: "2026-10-09",
    });
    expect(debt.calls).toEqual([{
      name: "create_time_tracking_transaction",
      args: expect.objectContaining({ p_type: "DEBT", p_expense_location_id: null }),
    }]);

    const withdrawal = rpcRecorder();
    await createTimePayrollTransaction(withdrawal.client as never, "ADMIN_REQUEST_WITHDRAWAL", {
      user_id: "72000000-0000-4000-8000-000000000002",
      amount: 500,
      effective_date: "2026-10-09",
    });
    expect(withdrawal.calls.map((call) => call.name)).toEqual([
      "create_time_tracking_withdrawal_with_payment",
    ]);

    const payroll = rpcRecorder();
    await createTimePayrollSlip(payroll.client as never, {
      user_id: "72000000-0000-4000-8000-000000000002",
      month: "2026-10",
      expected_net_pay: 0,
    });
    expect(payroll.calls.map((call) => call.name)).toEqual([
      "create_time_tracking_payroll_slip_with_payment",
    ]);
  });

  test("routes every approval through the source-amount-aware payment RPC", async () => {
    const approval = rpcRecorder();
    await decideTimePayrollPayment(
      approval.client as never,
      "payroll_slip",
      "74000000-0000-4000-8000-000000000001",
      {
        status: "APPROVED",
        payment: {
          channel: "outside_system",
          expenseLocationId: null,
          transferAmount: null,
          expectedSourceAmount: 500,
        },
      },
    );
    expect(approval.calls.map((call) => call.name)).toEqual([
      "decide_time_tracking_approval_with_payment",
    ]);

    const rejection = rpcRecorder();
    await decideTimePayrollPayment(
      rejection.client as never,
      "transaction",
      "74000000-0000-4000-8000-000000000002",
      { status: "REJECTED" },
    );
    expect(rejection.calls).toEqual([{
      name: "decide_time_tracking_approval",
      args: expect.objectContaining({ p_decision: "REJECTED", p_expense_location_id: null }),
    }]);
  });

  test("requires a payment contract only when a new payroll slip has a positive net amount", () => {
    expect(isValidPayrollSlipCreationPayment({ expected_net_pay: 0 })).toBe(true);
    expect(isValidPayrollSlipCreationPayment({ expected_net_pay: 0, payment: null })).toBe(true);
    expect(isValidPayrollSlipCreationPayment({
      expected_net_pay: 0,
      payment: {
        channel: "outside_system",
        expenseLocationId: null,
        transferAmount: null,
        expectedSourceAmount: 500,
      },
    })).toBe(false);
    expect(isValidPayrollSlipCreationPayment({ expected_net_pay: 500 })).toBe(false);
    expect(isValidPayrollSlipCreationPayment({ expected_net_pay: -1 })).toBe(false);
    expect(isValidPayrollSlipCreationPayment({
      expected_net_pay: 500,
      payment: {
        channel: "outside_system",
        expenseLocationId: null,
        transferAmount: null,
        expectedSourceAmount: 500,
      },
    })).toBe(true);
    expect(isValidPayrollSlipCreationPayment({
      expected_net_pay: 500,
      payment: {
        channel: "outside_system",
        expenseLocationId: null,
        transferAmount: null,
        expectedSourceAmount: 499,
      },
    })).toBe(false);
  });
});

test("cash currency preserves allocation, validates rounding and rejects transfers", async () => {
  const { billPayment } = await import("../src/lib/currency/payment");
  const input: PaymentAllocationInput = { channel: "branch_and_transfer", expenseLocationId: "84000000-0000-4000-8000-000000000001", transferAmount: 0, expectedSourceAmount: 10000 };
  for (const [baht, kip, difference] of [[4000,3900000,0],[3950,3935000,2500],[3999,3900000,-650]]) {
    const currencyPayment = { ...billPayment("mixed",10000,baht,650,5000), rateRevision: 1 };
    expect(parsePaymentAllocationInput({...input,currencyPayment},10000).currencyPayment).toMatchObject({baht,kip,roundingDifference:difference});
    expect(() => parsePaymentAllocationInput({...input,currencyPayment,transferAmount:1},10000)).toThrow("PAYMENT_INVALID_CURRENCY");
    expect(() => parsePaymentAllocationInput({...input,currencyPayment:{...currencyPayment,kip:kip+1}},10000)).toThrow("PAYMENT_INVALID_CURRENCY");
    expect(() => parsePaymentAllocationInput({...input,channel:"outside_system",expenseLocationId:null,transferAmount:null,currencyPayment},10000)).toThrow("PAYMENT_INVALID_OUTSIDE_SYSTEM");
  }
});

test("payment receipt and history retain the saved currency allocation", async () => {
  const { billPayment } = await import("../src/lib/currency/payment");
  const { isTimePayrollPaymentChangeReceipt } = await import("../src/lib/server/time-payroll-mutation-receipts");
  const currencyPayment = { ...billPayment("mixed",10000,3950,650,5000),rateRevision:1 };
  const expected = parsePaymentAllocationInput({channel:"branch_and_transfer",expenseLocationId:"84000000-0000-4000-8000-000000000001",transferAmount:0,expectedSourceAmount:10000,currencyPayment},10000);
  expect(isTimePayrollPaymentChangeReceipt({status:"updated",payment:expected},expected)).toBe(true);
  expect(isTimePayrollPaymentChangeReceipt({status:"updated",payment:{...expected,currencyPayment:undefined}},expected)).toBe(false);
  expect(paymentAllocationSourceLabel({...expected,sourceAmount:10000,locationName:"A"})).toContain("3,935,000 กีบ");
  const { buildPayrollSlipDocument, buildSlipDocumentDetailRows } = await import("../src/lib/time-tracking/slip-document");
  const paymentLabel = paymentAllocationSourceLabel({...expected,sourceAmount:10000,locationName:"A"});
  const document = buildPayrollSlipDocument({source:{id:"84000000-0000-4000-8000-000000000001",month:"2026-12",status:"APPROVED",total_days:20,daily_wage:500,gross_pay:10000,total_deductions:0,net_pay:10000,created_at:"2026-12-21T00:00:00Z",payment_label:paymentLabel,slip_data:null},employeeName:"Employee",generatedAt:"2026-12-21T00:00:00Z"});
  expect(buildSlipDocumentDetailRows(document)).toContainEqual({label:"วิธีจ่าย",value:paymentLabel});

});

test("SQL decimal receipts acknowledge valid fractional kip metadata and reject changed cash", async () => {
  const { billPayment } = await import("../src/lib/currency/payment");
  const { matchesPaymentAllocation } = await import("../src/lib/server/time-payroll-mutation-receipts");
  const payment = { ...billPayment("mixed",10000,4000.01,650.1234,5000), rateRevision: 1 };
  const expected = parsePaymentAllocationInput({
    channel: "branch_and_transfer", expenseLocationId: "84000000-0000-4000-8000-000000000001",
    expectedSourceAmount: 10000, transferAmount: 0, currencyPayment: payment,
  }, 10000);
  const databaseCash = { ...payment, kipBeforeRounding: 3900733.898766, roundingDifference: -733.898766 };
  expect(payment.roundingDifference).not.toBe(databaseCash.roundingDifference);
  expect(matchesPaymentAllocation({ ...expected, currencyPayment: databaseCash }, expected)).toBe(true);
  for (const patch of [{ kip: payment.kip + 1 }, { rateRevision: 2 }, { roundingDifference: -733.899 }]) {
    expect(matchesPaymentAllocation({ ...expected, currencyPayment: { ...databaseCash, ...patch } }, expected)).toBe(false);
  }
});

test("payment parser rejects non-string UUIDs and revisions outside the PostgreSQL integer range", () => {
  const input = { channel: "branch_and_transfer", expenseLocationId: "84000000-0000-4000-8000-000000000001",
    expectedSourceAmount: 10000, transferAmount: 0 } satisfies PaymentAllocationInput;
  for (const patch of [{ expenseLocationId: [input.expenseLocationId] }, { requestId: [input.expenseLocationId] },
    { expectedPaymentRevision: 2147483648 }]) {
    expect.soft(() => parsePaymentAllocationInput({ ...input, ...patch } as PaymentAllocationInput, 10000)).toThrow();
  }
});
