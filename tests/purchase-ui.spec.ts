import { purchaseProductPath, readPurchaseProduct } from "../src/lib/purchase-product";
import { expect, test } from "@playwright/test";
import { canMountPurchaseTab, DEFAULT_PURCHASE_UI, locationPurchaseUi, parsePurchaseUi, showsPurchaseTab, visibleApprovalCount, visiblePurchaseBadges, visibleThresholdAlert } from "../src/lib/lanflow/purchase-ui";
import { loadSourceModule } from "./helpers/load-source-module";
import type { Location } from "../src/types";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const branch = (id: string, rubber = true, cassava = true): Location => ({ id, name: id, code: id, active: true, purchaseUi: { rubber, cassava, revision: 1 } });
function storage() {
  const rows = new Map<string, string>();
  return { get length() { return rows.size; }, key: (i: number) => [...rows.keys()][i] ?? null,
    getItem: (key: string) => rows.get(key) ?? null, setItem: (key: string, value: string) => { rows.set(key, value); }, removeItem: (key: string) => { rows.delete(key); } };
}

test("false is preserved; only wholly missing legacy fields receive defaults", () => {
  expect(locationPurchaseUi({})).toEqual(DEFAULT_PURCHASE_UI);
  for (const rubber of [false, true]) for (const cassava of [false, true]) {
    expect(locationPurchaseUi({ show_rubber_ui: rubber, show_cassava_ui: cassava, purchase_ui_revision: 2 })).toEqual({ rubber, cassava, revision: 2 });
    const l = branch("a", rubber, cassava);
    expect(showsPurchaseTab("rubber", l)).toBe(rubber);
    expect(showsPurchaseTab("cassava-export", l)).toBe(cassava);
    expect(showsPurchaseTab("reports", l)).toBe(true);
  }
  for (const invalid of [{ rubber: true, cassava: true, revision: -1 }, { rubber: "false", cassava: true, revision: 0 }, { rubber: false, cassava: false, revision: 0.5 }]) expect(parsePurchaseUi(invalid)).toBeNull();
  expect(() => locationPurchaseUi({ show_rubber_ui: null })).toThrow();
});

test("old tabs cannot replace newer immutable receipts, including simultaneous persist interleaving", () => {
  const localStorage = storage();
  const cache = loadSourceModule<typeof import("../src/lib/lanflow/purchase-ui-cache")>("src/lib/lanflow/purchase-ui-cache.ts", {
    "@/lib/lanflow/purchase-ui": { parsePurchaseUi },
  }, { localStorage });
  const old = { rubber: true, cassava: true, revision: 1 }, latest = { rubber: false, cassava: false, revision: 2 };
  // Both tabs have already read their bootstrap before either of these writes.
  cache.rememberPurchaseUi("owner", "a", latest);
  cache.rememberPurchaseUi("owner", "a", old);
  expect(cache.latestPurchaseUi("owner", "a", old)).toEqual(latest);
  expect(cache.latestPurchaseUi("other-owner", "a", old)).toEqual(old);
  expect(cache.latestPurchaseUi("owner", "b", old)).toEqual(old);
  cache.rememberPurchaseUi("owner", "a", { ...latest, revision: 3, cassava: true });
  cache.rememberPurchaseUi("owner", "a", latest);
  expect(cache.latestPurchaseUi("owner", "a", old).revision).toBe(3);
  localStorage.setItem("lanflow:purchase-ui:owner:b:1", "corrupt-json");
  cache.rememberPurchaseUi("owner", "b", latest);
  expect(cache.latestPurchaseUi("owner", "b", old)).toEqual(latest);
  cache.clearPurchaseUiCache("owner");
  expect(cache.latestPurchaseUi("owner", "a", old)).toEqual(old);
});

test("bootstrap persistence from an old page does not downgrade offline reload", () => {
  const localStorage = storage();
  const module = loadSourceModule<typeof import("../src/lib/lanflow/bootstrap-cache")>("src/lib/lanflow/bootstrap-cache.ts", {}, { localStorage });
  const old = branch("a"), hidden = { ...old, purchaseUi: { rubber: false, cassava: false, revision: 9 } };
  const data = { locations: [old], profile: { id: "owner", locationIds: ["a"] }, selectedLocationId: "a", confirmationMinutes: 5, rubberWeightAlertConfig: { thresholdKg: 100, intervalMinutes: 5 } };
  module.writeBootstrapCache("owner", { ...data, locations: [hidden] } as Parameters<typeof module.writeBootstrapCache>[1]);
  module.writeBootstrapCache("owner", data as Parameters<typeof module.writeBootstrapCache>[1]);
  expect(module.readBootstrapCache("owner")?.locations[0].purchaseUi).toEqual(hidden.purchaseUi);
  expect(old.purchaseUi?.rubber).toBe(true); // The live page snapshot is unchanged.
  expect(module.readBootstrapCache("other-owner")).toBeNull();
});

test("multi-branch counts and badges only project presentation; original data is intact", () => {
  const a = branch("a", true, false), b = branch("b", false, true);
  const counts = { rubber: 8, cassava: 6, byLocation: { a: { rubber: 3, cassava: 4 }, b: { rubber: 5, cassava: 2 } } };
  expect(visibleApprovalCount(counts, [a, b], "rubber")).toBe(3);
  expect(visibleApprovalCount(counts, [a, b], "cassava")).toBe(2);
  expect(counts.cassava).toBe(6);
  expect(visibleApprovalCount({ rubber: 8, cassava: 6 }, [a, b], "cassava")).toBeUndefined();
  const badges = { rubber: 3, cassava: 4, "cash-count": 5, reports: 6 };
  expect(visiblePurchaseBadges(badges, a)).toEqual({ rubber: 3, "cash-count": 5, reports: 6 });
  expect(badges.cassava).toBe(4);
});

test("source access survives clearing navigation parameters and remains bound to branch/product", () => {
  const a = branch("a", false, false), b = branch("b", false, false);
  const source = { locationId: "a", tab: "cassava-export" as const };
  expect(canMountPurchaseTab("cassava-export", a, source)).toBe(true);
  expect(canMountPurchaseTab("cassava-export", b, source)).toBe(false);
  expect(canMountPurchaseTab("rubber-export", a, source)).toBe(false);
  expect(canMountPurchaseTab("cassava-export", a, null)).toBe(false);
});

test("weight presentation is scoped per candidate; cash/count and original alert stay intact", () => {
  const item = { locationId: "a", locationName: "a", groupId: "g", groupOrder: 1, value: 100, threshold: 10, calculatedAt: "2026-12-03T00:00:00Z" };
  const alert = { config: { thresholdKg: 100, intervalMinutes: 5 }, configuredCount: 4, checkedCount: 4,
    candidates: [{ ...item, kind: "weight" as const }, { ...item, kind: "cash" as const }, { ...item, kind: "count" as const }, { ...item, locationId: "b", kind: "cassava_weight" as const }], unavailable: [{ kind: "cassava_weight" as const, locationId: "a", locationName: "a", reason: "not_ready" as const }] };
  const result = visibleThresholdAlert(alert, [branch("a", false, false), branch("b")]);
  expect(result?.candidates.map(c => c.kind)).toEqual(["cash", "count", "cassava_weight"]);
  expect(result?.unavailable).toEqual([]);
  expect(alert.candidates).toHaveLength(4);
  expect(visibleThresholdAlert({ ...alert, candidates: [{ ...item, kind: "weight" }], unavailable: [] }, [branch("a", false, false)])).toBeNull();
});

// Execute the app's real navigation callbacks without mounting unrelated data
// workers. Keep the real cancelable leave event; replace only React setters.
function sourceNavigation(online = true, blockLeave = true) {
  const source = readFileSync("src/components/LanFlowApp.tsx", "utf8");
  const ast = ts.createSourceFile("LanFlowApp.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const app = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "BusinessLanFlowApp");
  if (!app?.body) throw new Error("Business app not found");
  const names = ["canOpenSourceLocation", "changeSelectedLocation", "openMoneyTransferSource", "openRubberBillSource", "openRubberExportSource"];
  const callbacks = app.body.statements.filter((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ""));
  expect(callbacks).toHaveLength(names.length);
  let bonusOpen = "";
  function findBonusCaller(node: ts.Node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === "BranchBonusModule") {
      const attribute = node.attributes.properties.find((item): item is ts.JsxAttribute => ts.isJsxAttribute(item) && item.name.getText(ast) === "onOpenSource");
      if (attribute?.initializer && ts.isJsxExpression(attribute.initializer)) bonusOpen = attribute.initializer.expression?.getText(ast) ?? "";
    }
    ts.forEachChild(node, findBonusCaller);
  }
  findBonusCaller(app); expect(bonusOpen).not.toBe("");
  const state = { location: "a", tab: "branch-bonus", purchaseSource: null as unknown, pendingBill: null as unknown,
    pendingExport: null as unknown, pendingTransfer: null as unknown };
  const window = new EventTarget();
  let proceed: (() => void) | undefined;
  let events = 0;
  window.addEventListener("lanflow:before-bonus-leave", event => {
    events++; if (!blockLeave) return;
    event.preventDefault(); proceed = (event as CustomEvent<{ proceed: () => void }>).detail.proceed;
  });
  const navigation = loadSourceModule<typeof import("../src/lib/branch-bonus/navigation")>("src/lib/branch-bonus/navigation.ts", {}, { window, CustomEvent });
  const code = ts.transpileModule(callbacks.map(node => node.getText(ast)).join("\n") + `\n({${names.join(",")},bonusOpen:${bonusOpen}})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const functions = runInNewContext(code, {
    purchaseProductPath, readPurchaseProduct, profile: {}, selectedLocationId: "a", activeTab: "branch-bonus", online,
    locations: [branch("a", false, false), branch("b", false, false)],
    canAccessSourceLocation: () => true, isDeviceOnline: () => online, withBonusLeaveGuard: navigation.withBonusLeaveGuard,
    showsPurchaseTab, canAccessReports: true, canAccessMoneyTransfer: true, toast: { error: () => {} },
    setSelectedLocationId: (value: string) => { state.location = value; },
    setActiveTab: (value: string) => { state.tab = value; },
    setPurchaseSource: (value: unknown) => { state.purchaseSource = value; },
    setPendingRubberBillSource: (value: unknown) => { state.pendingBill = value; },
    setPendingRubberExportSource: (value: unknown) => { state.pendingExport = value; },
    setPendingMoneyTransferSource: (value: unknown) => { state.pendingTransfer = value; },
  }) as {
    openRubberBillSource: (location: string, date?: string, product?: "rubber" | "cassava") => void;
    openRubberExportSource: (id: string, location: string, product?: "rubber" | "cassava") => void;
    openMoneyTransferSource: (id: string, location: string) => void;
    bonusOpen: (id: string, location: string, product?: "rubber" | "cassava") => void;
  };
  return { ...functions, state, events: () => events, confirm: () => { const callback = proceed; proceed = undefined; callback?.(); } };
}

test("source navigation waits for the leave decision before changing branch, page or document", () => {
  for (const product of ["rubber", "cassava"] as const) for (const location of ["a", "b"]) {
    const api = sourceNavigation();
    api.openRubberExportSource("export", location, product);
    expect(api.state).toEqual({ location: "a", tab: "branch-bonus", purchaseSource: null, pendingBill: null, pendingExport: null, pendingTransfer: null });
    expect(api.events()).toBe(1);
    api.confirm();
    expect(api.state.location).toBe(location);
    expect(api.state.tab).toBe(product === "cassava" ? "cassava-export" : "rubber-export");
    expect(api.state.pendingExport).toEqual({ exportId: "export", locationId: location });
    expect(api.state.purchaseSource).toEqual({ locationId: location, tab: api.state.tab });
  }
});

test("bill and transfer source intents also wait; offline cross-branch intent is rejected", () => {
  const bills = sourceNavigation(); bills.openRubberBillSource("b", "2026-12-03", "cassava");
  expect(bills.state.pendingBill).toBeNull(); expect(bills.state.tab).toBe("branch-bonus");
  bills.confirm(); expect(bills.state.pendingBill).toEqual({ locationId: "b", billDate: "2026-12-03" });
  expect(bills.state.tab).toBe("cassava");
  const transfer = sourceNavigation(); transfer.openMoneyTransferSource("transfer", "b");
  expect(transfer.state.pendingTransfer).toBeNull(); transfer.confirm();
  expect(transfer.state.pendingTransfer).toEqual({ transferId: "transfer", locationId: "b" });
  expect(transfer.state.location).toBe("b"); expect(transfer.state.tab).toBe("money-transfer");
  const offline = sourceNavigation(false); offline.openRubberBillSource("b", undefined, "cassava");
  expect(offline.state.tab).toBe("branch-bonus"); expect(offline.events()).toBe(0);
});

test("bonus source caller requires one confirmation and then navigates branch and export together", () => {
  const api = sourceNavigation(); api.bonusOpen("export", "b", "cassava");
  expect(api.state.tab).toBe("branch-bonus"); expect(api.events()).toBe(1);
  api.confirm();
  expect(api.state.location).toBe("b"); expect(api.state.tab).toBe("cassava-export"); expect(api.events()).toBe(1);
});

test("unguarded navigation remains immediate and offline cross-branch stays rejected", () => {
  const api = sourceNavigation(true, false); api.openRubberExportSource("export", "b", "cassava");
  expect(api.state.location).toBe("b"); expect(api.state.tab).toBe("cassava-export"); expect(api.events()).toBe(1);
  const offline = sourceNavigation(false, false); offline.openRubberBillSource("b", undefined, "cassava");
  expect(offline.state.location).toBe("a"); expect(offline.state.pendingBill).toBeNull(); expect(offline.events()).toBe(0);
});
