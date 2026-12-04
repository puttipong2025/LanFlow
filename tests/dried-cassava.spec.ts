import { expect, test } from "@playwright/test";
import { PURCHASE_PRODUCTS, readPurchaseProduct, requestPurchaseProduct, purchaseProductHeaders, purchaseProductLabel } from "../src/lib/purchase-product";
import { parsePurchaseUi, showsPurchaseProduct, visibleThresholdAlert } from "../src/lib/lanflow/purchase-ui";
import { parseIndividualBonus } from "../src/lib/branch-bonus/individual-input";
import { sendRubberBillCommand } from "../src/lib/rubber-bills/sync-request";
import { loadSourceModule } from "./helpers/load-source-module";
import type { Location } from "../src/types";
import { IDBFactory } from "fake-indexeddb";

test("three product headers retain identity; only absent legacy values default to rubber", () => {
  for (const product of PURCHASE_PRODUCTS) {
    expect(readPurchaseProduct(product)).toBe(product);
    expect(requestPurchaseProduct({ headers: purchaseProductHeaders(product) })).toBe(product);
  }
  expect(readPurchaseProduct(undefined)).toBe("rubber");
  expect(purchaseProductLabel("cassava")).toBe("หัวมัน");
  expect(purchaseProductLabel("dried_cassava")).toBe("มันแห้ง");
  for (const invalid of [null, "dried-cassava", "potato", "", 1]) expect(() => readPurchaseProduct(invalid)).toThrow("PURCHASE_PRODUCT_INVALID");
  expect(purchaseProductHeaders("rubber", { "X-Lanflow-Product": "dried_cassava" }).has("X-Lanflow-Product")).toBe(false);
});

test("all eight visibility combinations stay independent; old payloads retain legacy flags", () => {
  for (const rubber of [true, false]) for (const cassava of [true, false]) for (const dried_cassava of [true, false]) {
    const purchaseUi = parsePurchaseUi({ rubber, cassava, dried_cassava, revision: 1 })!;
    for (const product of PURCHASE_PRODUCTS) expect(showsPurchaseProduct({ purchaseUi }, product)).toBe(purchaseUi[product]);
  }
  const old = parsePurchaseUi({ rubber: false, cassava: true, revision: 8 })!;
  expect(showsPurchaseProduct({ purchaseUi: old }, "rubber")).toBe(false);
  expect(showsPurchaseProduct({ purchaseUi: old }, "cassava")).toBe(true);
  expect(showsPurchaseProduct({ purchaseUi: old }, "dried_cassava")).toBe(false);
  expect(parsePurchaseUi({ rubber: true, cassava: true, dried_cassava: null, revision: 0 })).toBeNull();
});

test("hidden dried alerts follow automatic visibility and manual manager inspection", () => {
  const location = { id: "a", active: true, purchaseUi: { rubber: true, cassava: true, dried_cassava: false, revision: 1 } } as Location;
  const alert = { config: { intervalMinutes: 5, thresholdKg: 100 }, configuredCount: 1, checkedCount: 1,
    candidates: [{ kind: "dried_cassava_weight" as const, locationId: "a", locationName: "a", groupId: "g", groupOrder: 1, threshold: 100, value: 120, calculatedAt: "2026-12-04T00:00:00Z" }], unavailable: [] };
  expect(visibleThresholdAlert(alert, [location])).toBeNull();
  expect(visibleThresholdAlert(alert, [location], { manual: true, canInspect: true })?.candidates).toHaveLength(1);
});

test("bonus accepts dried rates separately and rejects excluded products or multiplied counting money", () => {
  const id = "ba010000-0000-4000-8000-000000000001";
  const rate = { rate: .1, lossTarget: 2, ageTarget: 4, lossWeight: 70, ageWeight: 30 };
  const input = { profileId: id, days: [{ date: "2020-01-01", locationId: id }], branches: [{ locationId: id, countRate: 10, ...rate, dried_cassava: rate }] };
  expect(parseIndividualBonus(input)?.branches[0].dried_cassava).toEqual(rate);
  for (const bad of [{ ...rate, countRate: 10 }, { ...rate, excluded: true }, null]) {
    expect(parseIndividualBonus({ ...input, branches: [{ ...input.branches[0], dried_cassava: bad }] })).toBeNull();
  }
});

test("offline upload sends persisted dried identity even when the active page is rubber", async () => {
  let headers: Headers | undefined;
  const api = loadSourceModule<{ sendRubberBillCommand: typeof sendRubberBillCommand }>("src/lib/rubber-bills/sync-request.ts", {
    "@/lib/auth-fetch": { authFetch: async (_url: string, init: RequestInit) => {
      headers = new Headers(init.headers); return Response.json({ status: "synced" });
    } },
  });
  const event = { id: "dried", ownerUserId: "owner", locationId: "a", entity: "rubber_bills" as const, operation: "create" as const,
    timestamp: 1, status: "pending" as const, payload: { productType: "dried_cassava" } };
  await api.sendRubberBillCommand(event, event.payload);
  expect(headers?.get("X-Lanflow-Product")).toBe("dried_cassava");
});

test("new offline protocol preserves v11 work and prevents old uploaders reopening the outbox", async () => {
  const indexedDB = new IDBFactory();
  const old = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("lanflow_sync_db", 11);
    request.onupgradeneeded = () => request.result.createObjectStore("sync_queue", { keyPath: "queueId", autoIncrement: true });
    request.onerror = () => reject(request.error); request.onsuccess = () => resolve(request.result);
  });
  const tx = old.transaction("sync_queue", "readwrite");
  tx.objectStore("sync_queue").put({ queueId: 1, id: "old-head", ownerUserId: "owner", locationId: "a", payload: { productType: "cassava" } });
  await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  old.onversionchange = () => old.close();
  const api = loadSourceModule<typeof import("../src/lib/idb-core")>("src/lib/idb-core.ts", {}, { window: { indexedDB } });
  const upgraded = await api.getSyncDb(); expect(upgraded.version).toBe(12);
  const retained = await new Promise<unknown[]>((resolve, reject) => {
    const read = upgraded.transaction("sync_queue").objectStore("sync_queue").getAll();
    read.onsuccess = () => resolve(read.result); read.onerror = () => reject(read.error);
  });
  expect(retained).toEqual([{ queueId: 1, id: "old-head", ownerUserId: "owner", locationId: "a", payload: { productType: "cassava" } }]);
  upgraded.close();
  const legacy = indexedDB.open("lanflow_sync_db", 11);
  expect(await new Promise<string>((resolve) => { legacy.onerror = () => resolve(legacy.error!.name); })).toBe("VersionError");
});

test("legacy-tab cached saves cannot erase a known dried flag while updating head/rubber flags", () => {
  const entries = new Map<string, string>();
  const localStorage = { get length() { return entries.size; }, key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => entries.set(key, value) };
  const api = loadSourceModule<typeof import("../src/lib/lanflow/purchase-ui-cache")>("src/lib/lanflow/purchase-ui-cache.ts", {}, { localStorage });
  const known = { rubber: true, cassava: true, dried_cassava: true, revision: 4 };
  api.rememberPurchaseUi("owner", "a", known);
  api.rememberPurchaseUi("owner", "a", { rubber: false, cassava: true, revision: 5 });
  expect(api.latestPurchaseUi("owner", "a", known)).toEqual({ rubber: false, cassava: true, dried_cassava: true, revision: 5 });
  api.rememberPurchaseUi("owner", "a", { rubber: false, cassava: true, dried_cassava: false, revision: 6 });
  expect(api.latestPurchaseUi("owner", "a", known).dried_cassava).toBe(false);
});
