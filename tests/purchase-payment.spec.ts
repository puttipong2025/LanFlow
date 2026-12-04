import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IDBFactory } from "fake-indexeddb";
import { loadSourceModule } from "./helpers/load-source-module";
import * as queue from "../src/lib/idb-queue";
import { billPayment } from "../src/lib/currency/payment";
import { immediateRubberReceipt } from "../src/lib/rubber-bills/immediate-receipt";
import { bangkokDateString } from "../src/lib/bangkok-date";
import type { EffectiveRubberApprovalSettings, RubberBill } from "../src/types";

const owner = "ad000000-0000-4000-8000-000000000001", branch = "ad000000-0000-4000-8000-000000000002";
const settings: EffectiveRubberApprovalSettings = { locationId: branch, centralPrice: 40, priceAllowance: 0,
  effectivePriceCap: 40, editWindowMinutes: 60, priceRuleRevision: 1, nonCurrentDateRequiresApproval: false, groupId: null, ruleSource: "ungrouped" };
function bill(synced = false): RubberBill {
  return { id: synced ? owner : "local", clientTempId: "local", localBillNo: "LOCAL", serverBillNo: synced ? "SERVER" : undefined,
    syncStatus: synced ? "synced" : "pending", serverSubmissionAttempted: false, revisionNo: synced ? 1 : 0,
    serverCreatedAt: new Date().toISOString(), billDate: bangkokDateString(), locationId: branch,
    customerName: "Payment", billType: "บิลเครื่องชั่งเล็ก", recordStatus: "active", idempotencyKey: "local", billNo: "LOCAL",
    weight: 10, netWeight: 10, deductWeight: 0, rubberValue: 300, weighValueTotal: 300, price: 30,
    deductionTotal: 0, payableBeforeRounding: 300, netTotal: 300, acidPackCount: 0,
    weighItems: [{ id: "w", label: "1", inWeight: 10, outWeight: 0, netWeight: 10, price: 30 }], acidItems: [], debtItems: [],
    createdByUserId: owner, createdByName: "Operator", createdByPhone: "000", clientCreatedAt: new Date().toISOString(),
    clientRecordedAt: new Date().toISOString(), approvalState: "not_required" };
}

test("control: valid cached rate needs no sync or native share API to enable payment; pending block does", () => {
  const { RubberPaymentDialog } = loadSourceModule<typeof import("../src/components/rubber-bills/RubberPaymentDialog")>(
    "src/components/rubber-bills/RubberPaymentDialog.tsx", {
      "@/components/shared/ModalShell": { ModalShell: ({ children }: { children: unknown }) => children },
      "@/components/currency/PaymentFields": { PaymentFields: () => null },
    });
  const props = { bill: bill(), location: { kipSettings: { visible: true, rate: 600, revision: 1 } } as never,
    onSave: async () => {}, onClose: () => {} };
  expect(renderToStaticMarkup(createElement(RubberPaymentDialog, { ...props, blockReason: null }))).not.toContain('disabled=""');
  expect(renderToStaticMarkup(createElement(RubberPaymentDialog, { ...props, blockReason: "บิลนี้กำลังรอซิงก์" }))).toContain("<fieldset disabled");
});

test("currency corrections cannot issue an immediate edited receipt but unchanged allocation can", () => {
  const previous = { ...bill(true), currencyPayment: billPayment("mixed", 300, 100, 600) };
  expect(immediateRubberReceipt({ ...previous, currencyPayment: billPayment("kip", 300, 0, 600) }, settings, previous)).toBeNull();
  expect(immediateRubberReceipt({ ...previous }, settings, previous)).not.toBeNull();
  expect(immediateRubberReceipt({ ...previous }, settings)).toBeNull();
  const larger = { ...previous, netTotal: 400, currencyPayment: billPayment("mixed", 400, 100, 600) };
  expect(immediateRubberReceipt(larger, settings, previous)).not.toBeNull();
});

for (const productType of ["rubber", "cassava", "dried_cassava"] as const) test(`${productType}: offline payment replaces only its unsubmitted create atomically`, async () => {
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() });
  Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberBills")>("src/hooks/useRubberBills.ts", {
    "@tanstack/react-query": { useQueryClient: () => ({}), useMutation: (o: { mutationFn: unknown }) => ({ mutateAsync: o.mutationFn }) },
    "@/lib/idb-queue": queue,
  }, { navigator: { onLine: false } });
  const actions = hook.useRubberBillMutations(branch, owner, settings);
  const source = { ...bill(), productType };
  const saved = await actions.addBill(source);
  const event = "committedLocalEvent" in saved ? saved.committedLocalEvent! : undefined;
  expect(event).toBeTruthy();
  await actions.updateBill({ ...source, currencyPayment: billPayment("kip", 300, 0, 600) }, source, event);
  const [replaced] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
  expect(replaced.operation).toBe("create"); expect(replaced.payload.commandId).toBe(event!.payload.commandId);
  expect(replaced.payload.currencyPayment.kip).toBe(180000);
  const simultaneous = await Promise.allSettled([
    actions.updateBill({ ...source, currencyPayment: billPayment("baht", 300, 0, 600) }, source, replaced),
    actions.updateBill({ ...source, currencyPayment: billPayment("mixed", 300, 100, 600) }, source, replaced),
  ]);
  expect(simultaneous.filter(result => result.status === "fulfilled")).toHaveLength(1);
  const [winner] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
  const stale = await actions.updateBill({ ...source, currencyPayment: billPayment("kip", 300, 0, 600) }, source, replaced).then(() => null, error => error.message);
  expect(stale).toContain("ถูกเปลี่ยน");
  expect(winner.payload.commandId).toBe(event!.payload.commandId);
  await queue.updateSyncEvent({ ...winner, serverSubmissionAttempted: true });
  const reason = await actions.updateBill({ ...source, currencyPayment: billPayment("baht", 300, 0, 600) }, source, winner).then(() => null, error => error.message);
  expect(reason).toContain("ถูกเปลี่ยน");
  expect((await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch }))[0].payload).toEqual(winner.payload);
});

test("purchase share retains a prepared retry, invokes native sharing in the click, and preserves legacy download policy", async () => {
  const states: unknown[] = []; let cursor = 0, handoffs = 0, legacy = 0, outcome = "fail", current = true;
  const controller = { current: null };
  const file = new File(["%PDF-test"], "receipt.pdf", { type: "application/pdf" });
  const module = loadSourceModule<typeof import("../src/hooks/usePurchasePdfShare")>("src/hooks/usePurchasePdfShare.ts", {
    react: { useRef: () => controller, useEffect: () => {}, useCallback: (fn: unknown) => fn,
      useState: (initial: unknown) => { const i = cursor++; if (!(i in states)) states[i] = initial;
        return [states[i], (value: unknown) => { states[i] = value; }]; } },
    "@/lib/rubber-bills/print-receipt": { createReceiptPdfFile: async () => file,
      sharePreparedReceiptPdf: async () => { handoffs++; if (outcome === "fail") throw new Error("activation"); return outcome; },
      shareReceiptPdf: async () => { legacy++; return "downloaded"; } },
  }, { DOMException, requestAnimationFrame: (callback: () => void) => callback() });
  const render = () => { cursor = 0; return module.usePurchasePdfShare(); };
  let api = render();
  await api.sharePdfOnly(async () => ({ html: "receipt", filename: file.name }), () => current);
  api = render(); expect(api.canRetry).toBe(true); expect(legacy).toBe(0);
  outcome = "shared";
  const retry = api.retryShare();
  expect(handoffs).toBe(2); // No yield occurs before the prepared native call.
  await retry; api = render(); expect(api.canRetry).toBe(false);
  outcome = "cancelled";
  await api.sharePdfOnly(async () => ({ html: "receipt", filename: file.name }), () => current);
  api = render(); expect(api.canRetry).toBe(true); expect(api.retryError).toBeNull();
  current = false; api = render(); expect(api.canRetry).toBe(false);
  await api.retryShare(); expect(handoffs).toBe(3);
  const shared = loadSourceModule<typeof import("../src/hooks/useSharePdf")>("src/hooks/useSharePdf.ts", {
    react: { useRef: () => controller, useEffect: () => {}, useCallback: (fn: unknown) => fn, useState: (value: unknown) => [value, () => {}] },
    "@/lib/rubber-bills/print-receipt": { shareReceiptPdf: async () => { legacy++; return "downloaded"; } },
  });
  await shared.useSharePdf().sharePdf(() => ({ html: "other document", filename: "other.pdf" }));
  expect(legacy).toBe(1);
});

test("correcting a rejected central draft still creates a new command identity", async () => {
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() });
  Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
  const network = { onLine: false };
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberBills")>("src/hooks/useRubberBills.ts", {
    "@tanstack/react-query": { useQueryClient: () => ({}), useMutation: (o: { mutationFn: unknown }) => ({ mutateAsync: o.mutationFn }) },
    "@/lib/idb-queue": queue,
  }, { navigator: network });
  const actions = hook.useRubberBillMutations(branch, owner, settings);
  await actions.addBill(bill());
  const [event] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
  await queue.updateSyncEvent({ ...event, status: "failed", failureHttpStatus: 400, centralAccepted: true, serverSubmissionAttempted: false });
  network.onLine = true;
  await actions.updateBill({ ...bill(), customerName: "Corrected" });
  const [corrected] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
  expect(corrected.status).toBe("pending"); expect(corrected.centralAccepted).toBe(false);
  expect(corrected.payload.commandId).not.toBe(event.payload.commandId);
});
