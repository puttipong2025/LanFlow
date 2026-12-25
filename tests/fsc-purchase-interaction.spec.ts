import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { DEFAULT_FSC_NOTICE } from "../src/lib/rubber-bills/fsc-purchase";
import { buildRubberBillReceiptModel } from "../src/components/rubber-bills/bill-display";
import type { Location, Profile, RubberBill } from "../src/types";

function runtime() {
  const slots: any[] = []; let cursor = 0;
  const jsx = (type: any, props: any) => ({ type, props });
  return {
    dependencies: {
      react: { useState(initial: any) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
        return [slots[i], (value: any) => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }]; },
      useRef(initial: any) { const i = cursor++; return slots[i] ?? (slots[i] = { current: initial }); },
      useMemo: (fn: any) => fn(), useEffect: () => {} },
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    },
    render(fn: () => any) { cursor = 0; return fn(); },
  };
}
function nodes(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (typeof tree?.type === "function" && tree.type.name === "FscSettingsFields") return nodes(tree.type(tree.props));
  return tree?.props ? [tree, ...nodes(tree.props.children)] : [];
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const location = { id: "branch", name: "Test", fscSettings: { enabled: false, revision: 1, mode: "choice", rate: 1.5, notice: DEFAULT_FSC_NOTICE } } as Location;
function modalHarness() {
  const state = runtime(); let saved: RubberBill | undefined;
  const api = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillModal")>("src/components/rubber-bills/RubberBillModal.tsx", {
    ...state.dependencies,
    "@/lib/purchase-product-context": { usePurchaseProduct: () => "rubber", usePurchaseCopy: () => (s: string) => s },
    "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
    "@/hooks/useAcidProducts": { useAcidProducts: () => ({ products: [] }) },
    "@/hooks/useAcidStock": { useAcidStock: () => ({ balances: [], balancesLoading: false }) },
    "@/lib/form-drafts": { deleteFormDraft: async () => {} },
    "@/lib/swal": {}, sonner: { toast: { error: () => {} } },
  }, {
    FormData: class { get() { return "บิลเครื่องชั่งเล็ก"; } },
    requestAnimationFrame: (callback: () => void) => { callback(); return 0; }, HTMLElement: class {},
  });
  const props: Parameters<typeof api.RubberBillModal>[0] = {
    selectedLocation: location, profile: { id: "owner", name: "Test", phone: "000" } as Profile,
    bill: null, customers: [], policyStatus: "loading", effectivePriceCap: undefined, onClose() {},
    onSave(bill) { saved = bill; },
  };
  return { props, render: () => state.render(() => api.RubberBillModal(props)), saved: () => saved };
}
test("the unselected bill type follows updated branch modes without losing the form", () => {
  const h = modalHarness();
  h.props.selectedLocation = { ...location, fscSettings: { ...location.fscSettings!, mode: "legacy" } };
  expect(h.render().props.onChoose).toBeUndefined();
  nodes(h.render()).find(n => n.type === "input" && n.props.name === "customerName").props.onChange({ target: { value: "Keep this customer" } });
  h.props.selectedLocation = { ...location, fscSettings: { ...location.fscSettings!, mode: "choice", revision: 2 } };
  expect(h.render().props.onChoose).toBeTruthy();
  h.props.selectedLocation = { ...location, fscSettings: { ...location.fscSettings!, mode: "normal", revision: 3 } };
  expect(h.render().props.onChoose).toBeUndefined();
  expect(nodes(h.render()).find(n => n.type === "input" && n.props.name === "customerName").props.value).toBe("Keep this customer");
});
test("new FSC guards phone and policy before accepting a name and preserves phone on saved edits", async () => {
  const h = modalHarness();
  h.render().props.onChoose(true, [1,2], "0800000000");
  expect(h.render().props.onChoose).toBeTruthy();
  h.props.policyStatus = "ready"; h.props.effectivePriceCap = 20;
  for (const phone of [undefined, "080000000", "0800000000\n"]) {
    h.render().props.onChoose(true, [1,2], phone);
    expect(h.render().props.onChoose).toBeTruthy();
  }
  h.render().props.onChoose(true, [1,2], "0800000000");
  let tree = h.render();
  expect(nodes(tree).find(n => n.props.name === "fscContactPhone").props).toMatchObject({ value: "0800000000", readOnly: true });
  const input = nodes(tree).find(n => n.type === "input" && n.props.name === "customerName");
  expect(input.props.value).toBe(""); expect(input.props.readOnly).not.toBe(true);
  input.props.onChange({ target: { value: "ทอน" } });
  tree = h.render();
  nodes(tree).filter(n => n.type?.name === "InlineNumber")[0].props.onChange(1000);
  tree = h.render();
  await nodes(tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {}, nativeEvent: {}, currentTarget: { querySelectorAll: () => [] } });
  expect(h.saved()?.customerName).toBe("ทอน");
  expect(h.saved()?.purchaseFsc?.contactPhone).toBe("0800000000");
  expect(h.saved()?.netTotal).toBe(21500);
  for (const phone of [undefined, "0800000000"]) {
    const edit = modalHarness();
    edit.props.bill = { ...h.saved()!, purchaseFsc: { ...h.saved()!.purchaseFsc!, ...(phone ? { contactPhone: phone } : {}) } };
    if (!phone) delete edit.props.bill.purchaseFsc!.contactPhone;
    expect(edit.render().props.onChoose).toBeUndefined();
    expect(nodes(edit.render()).find(n => n.type === "input" && n.props.name === "customerName").props.value).toBe("ทอน");
  }
});
for (const variant of ["canonical", "whitespace", "extra"] as const) test(`editing an existing FSC bill preserves its ${variant} snapshot`, async () => {
    const h = modalHarness();
    const purchaseFsc = { kind: "fsc" as const, documents: [1, 2], sixCuts: true, basePrice: 20, rate: 1.5, price: 21.5,
      settingsRevision: 1, contactPhone: "0800000000", notice: { ...DEFAULT_FSC_NOTICE,
        ...(variant === "whitespace" ? { headline: "  สมัคร FSC\n ", promotion: { mode: "text" as const, text: "  ติดต่อสาขา  " } } : {}) },
      ...(variant === "extra" ? { sourceVersion: "accepted-v1" } : {}) };
    h.props.bill = { id: "server", clientTempId: "local", customerName: "ทอน", billDate: "2026-12-17", purchaseFsc,
      weighItems: [{ id: "w", label: "ชั่ง1", inWeight: 1000, outWeight: 0, netWeight: 1000, price: 21.5 }],
      deductWeight: 0, acidItems: [], debtItems: [] } as unknown as RubberBill;
    h.props.policyStatus = "ready"; h.props.effectivePriceCap = 20;
    const tree = h.render();
    expect(tree.props.onChoose).toBeUndefined();
    await nodes(tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {}, nativeEvent: {}, currentTarget: { querySelectorAll: () => [] } });
    expect(h.saved()?.purchaseFsc).toEqual(purchaseFsc);
    expect(h.saved()?.customerName).toBe("ทอน");
    expect(h.saved()?.netTotal).toBe(21500);
});
test("choosing a normal bill before policy loads uses the ready policy in its saved promotion", async () => {
  const h = modalHarness();
  h.render().props.onChoose(false, []);
  h.props.policyStatus = "ready"; h.props.effectivePriceCap = 21;
  h.props.selectedLocation = { ...location, fscSettings: { ...location.fscSettings!, rate: 2, revision: 2 } };
  let tree = h.render();
  nodes(tree).find(n => n.type === "input" && n.props.name === "customerName").props.onChange({ target: { value: "Customer" } });
  tree = h.render();
  nodes(tree).filter(n => n.type?.name === "InlineNumber")[0].props.onChange(1000);
  tree = h.render();
  nodes(tree).filter(n => n.type?.name === "InlineNumber")[3].props.onChange(20);
  tree = h.render();
  await nodes(tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {}, nativeEvent: {}, currentTarget: { querySelectorAll: () => [] } });
  expect(h.saved()?.netTotal).toBe(20000);
  expect(h.saved()?.purchaseFsc).toMatchObject({ kind: "normal", basePrice: 21, rate: 2, price: 23, settingsRevision: 2 });
  expect(buildRubberBillReceiptModel(h.saved()!).fscIncrease).toBe(2000);
  const payment = modalHarness();
  payment.props.policyStatus = "ready"; payment.props.effectivePriceCap = 20;
  payment.props.selectedLocation = { ...location, fscSettings: { ...location.fscSettings!, mode: "legacy" }, kipSettings: { visible: true, rate: 500, revision: 1 } };
  let paymentTree = payment.render();
  nodes(paymentTree).find(n => n.type === "input" && n.props.name === "customerName").props.onChange({ target: { value: "Payment customer" } });
  paymentTree = payment.render();
  const summary = nodes(paymentTree).find(n => n.props.calculation);
  summary.props.onPriceAdjustmentApply(summary.props.weighItems.map((item: any) => ({ ...item, inWeight: 1000, outWeight: 0, netWeight: 1000, price: 20 })), 0);
  paymentTree = payment.render();
  await nodes(paymentTree).find(n => n.type === "form").props.onSubmit({ preventDefault() {}, nativeEvent: {}, currentTarget: { querySelectorAll: () => [] } });
  expect(payment.render().props.title).toBe("เลือกวิธีจ่าย");
  payment.props.selectedLocation = { ...payment.props.selectedLocation, fscSettings: { ...location.fscSettings!, mode: "choice", revision: 2 } };
  expect(payment.render().props.title).toBe("เลือกวิธีจ่าย");
});
test("legacy folds FSC settings and preserves all values when switching back before saving", async () => {
  const state = runtime(); let posted: any;
  const notice = { ...DEFAULT_FSC_NOTICE, promotion: { mode: "text" as const, text: "ข้อความทดสอบ\nติดต่อสาขา" } };
  const api = loadSourceModule<typeof import("../src/components/admin/BranchFscCouponSettings")>("src/components/admin/BranchFscCouponSettings.tsx", {
    ...state.dependencies, "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries: async () => {} }) },
    "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
    "@/lib/auth-fetch": { authFetch: async (_: string, options: RequestInit) => {
      if (options.method === "PATCH") { posted = JSON.parse(options.body as string); return Response.json({ settings: { ...posted, revision: 2 } }); }
      return Response.json({ settings: { ...location.fscSettings, notice, rate: 2 } });
    } },
  });
  const render = () => state.render(() => api.BranchFscCouponSettings({ location, owner: "owner" }));
  nodes(render()).find(n => n.props.label === "รูปแบบบิลยาง").props.onClick(); await tick(); await tick();
  expect(nodes(render()).some(n => n.type === "textarea" && n.props.value === notice.promotion.text)).toBe(true);
  nodes(render()).find(n => n.type === "input" && n.props.value === "legacy").props.onChange();
  expect(nodes(render()).some(n => n.type === "textarea")).toBe(false);
  expect(nodes(render()).some(n => n.props["aria-label"] === "ตัวอย่างประกาศ")).toBe(false);
  expect(nodes(render()).some(n => n.type === "input" && n.props.name === "fscPromotion")).toBe(false);
  expect(nodes(render()).some(n => n.type === "input" && n.props.type === "checkbox")).toBe(true);
  nodes(render()).find(n => n.type === "input" && n.props.value === "normal").props.onChange();
  const editor = nodes(render()).find(n => n.type === "textarea" && n.props.value === notice.promotion.text);
  expect(editor).toBeTruthy();
  const atLimit = "🌱".repeat(500);
  editor.props.onChange({ target: { value: atLimit + "🌱" } });
  expect(nodes(render()).find(n => n.type === "textarea" && n.props.value === atLimit)).toBeTruthy();
  expect(nodes(render()).find(n => n.type === "input" && n.props.type === "number").props.value).toBe(2);
  nodes(render()).find(n => n.type === "form").props.onSubmit({ preventDefault() {} }); await tick(); await tick();
  expect(posted.notice).toEqual({ ...notice, promotion: { mode: "text", text: atLimit } });
  expect(posted.rate).toBe(2); expect(posted.mode).toBe("normal");
});
test("lost settings responses reconcile every saved field and preserve a conflicting announcement", async () => {
  for (const changedText of ["หมดเขตใหม่", "  \nหมดเขตใหม่ \n"]) {
  for (const conflict of [false, true]) {
    const state = runtime(); let current = location.fscSettings!, invalidations = 0;
    const api = loadSourceModule<typeof import("../src/components/admin/BranchFscCouponSettings")>("src/components/admin/BranchFscCouponSettings.tsx", {
      ...state.dependencies, "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries: async () => { invalidations++; } }) },
      "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
      "@/lib/auth-fetch": { authFetch: async (_: string, options: RequestInit) => {
        if (options.method === "PATCH") {
          const saved = JSON.parse(options.body as string);
          current = { ...saved, revision: saved.revision + 1, notice: conflict ? { ...saved.notice, deadline: "จากอีกเครื่อง" } : saved.notice };
          throw new Error("lost response");
        }
        return Response.json({ settings: current });
      } },
    });
    const render = () => state.render(() => api.BranchFscCouponSettings({ location, owner: "owner" }));
    expect(nodes(render()).find(n => n.props.label === "รูปแบบบิลยาง").props.enabled).toBe(true);
    nodes(render()).find(n => n.props.label === "รูปแบบบิลยาง").props.onClick();
    await tick(); await tick();
    let tree = render();
    const textarea = nodes(tree).find(n => n.type === "textarea" && n.props.value === DEFAULT_FSC_NOTICE.deadline);
    textarea.props.onChange({ target: { value: changedText } });
    tree = render(); nodes(tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {} });
    await tick(); await tick(); tree = render();
    expect(invalidations).toBe(conflict ? 0 : 1);
    expect(nodes(tree).some(n => n.type === "form")).toBe(conflict);
    if (conflict) expect(nodes(tree).some(n => n.props.role === "alert")).toBe(true);
  }
  }
});
test("the real bill form converts OCR and normal drafts, locks new rows and preserves existing FSC edits", () => {
  const purchase = { kind: "fsc" as const, documents: [3,4], sixCuts: true, basePrice: 20, rate: 1.5, price: 21.5, settingsRevision: 1, notice: DEFAULT_FSC_NOTICE };
  for (const variant of ["ocr", "normal", "fsc", "rejected"] as const) {
    const state = runtime();
    const api = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillModal")>("src/components/rubber-bills/RubberBillModal.tsx", {
      ...state.dependencies,
      "@/lib/purchase-product-context": { usePurchaseProduct: () => "rubber", usePurchaseCopy: () => (s: string) => s },
      "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
      "@/hooks/useAcidProducts": { useAcidProducts: () => ({ products: [] }) },
      "@/hooks/useAcidStock": { useAcidStock: () => ({ balances: [], balancesLoading: false }) },
      "@/lib/form-drafts": { deleteFormDraft: async () => {} },
      "@/lib/swal": {}, sonner: { toast: { error: () => {} } },
    });
    const bill = variant === "ocr" ? null : { id: "draft", clientTempId: "draft", weighItems: [{ id: "w", label: "ชั่ง1", inWeight: 900, outWeight: 0, netWeight: 900, price: variant === "fsc" || variant === "rejected" ? 21.5 : 20 }], debtItems: [{ id: "d", title: "หักเงิน", amount: 350 }], deductWeight: 0, priceAdjustmentTarget: variant === "normal" ? 500 : 0, ...(variant === "fsc" || variant === "rejected" ? { purchaseFsc: purchase } : {}), ...(variant === "rejected" ? { canCorrectSyncFailure: true, serverSubmissionAttempted: false, syncStatus: "failed" } : {}) } as RubberBill;
    const render = () => state.render(() => api.RubberBillModal({
      selectedLocation: variant === "fsc" ? { ...location, fscSettings: { ...location.fscSettings!, mode: "legacy", rate: 2 } } : variant === "rejected" ? { ...location, fscSettings: { ...location.fscSettings!, rate: 2, revision: 2 } } : location,
      profile: { id: "owner", name: "Test" } as Profile, bill, effectivePriceCap: 20,
      customers: [], initialOcrDraft: variant === "ocr" ? { uploadId: "ocr", inWeight: 1000, outWeight: 0, billDate: "2026-12-17", deductWeight: 0, ocrTotal: 20000, suggestedPrice: 20 } : null,
      onClose() {}, onSave() {},
    }));
    let tree = render();
    if (variant !== "fsc") { expect(tree.props.onChoose).toBeTruthy(); tree.props.onChoose(true, [3,4], "0800000000"); tree = render(); }
    else expect(tree.props.onChoose).toBeUndefined();
    let summary = nodes(tree).find(n => n.props.calculation);
    expect(summary.props.priceLocked).toBe(true);
    expect(summary.props.priceAdjustmentTarget).toBe(0);
    expect(summary.props.weighItems.every((item: any) => item.price === (variant === "rejected" ? 22 : 21.5))).toBe(true);
    expect(summary.props.calculation.netTotal).toBe(variant === "ocr" ? 21500 : variant === "rejected" ? 19450 : 19000);
    nodes(tree).find(n => n.type === "button" && n.props.children === "เพิ่มรายการชั่ง").props.onClick();
    summary = nodes(render()).find(n => n.props.calculation);
    expect(summary.props.weighItems).toHaveLength(2);
    expect(summary.props.weighItems[1].price).toBe(variant === "rejected" ? 22 : 21.5);
  }
});
