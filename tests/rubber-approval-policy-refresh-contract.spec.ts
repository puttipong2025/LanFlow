import { purchaseContextDependencies } from "./helpers/purchase-context";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { loadSourceModule } from "./helpers/load-source-module";

const moduleSource = readFileSync(
  "src/components/rubber-bills/RubberBillsModule.tsx",
  "utf8",
).replace(/\r\n/g, "\n");
const policyPanelSource = readFileSync(
  "src/components/rubber-bills/RubberApprovalPolicyPanel.tsx",
  "utf8",
).replace(/\r\n/g, "\n");
const policyHookSource = readFileSync(
  "src/hooks/useRubberApprovalGroups.ts",
  "utf8",
).replace(/\r\n/g, "\n");

function functionBody(source: string, name: string, nextMarker: string) {
  const start = source.indexOf(`function ${name}`);
  const end = source.indexOf(nextMarker, start + 1);
  expect(start, `${name} must exist`).toBeGreaterThanOrEqual(0);
  expect(end, `${nextMarker} must follow ${name}`).toBeGreaterThan(start);
  return source.slice(start, end);
}

test("create opens without awaiting policy, while OCR and edit retain their policy gate", () => {
  const create = functionBody(moduleSource, "openAdd", "function openOcrReview");
  expect(create).toContain("void refreshPolicy()");
  expect(create).not.toContain("await refreshPolicyBeforeOpeningBill()");
  expect(create).toContain("setModalOpen(true)");
  expect(create.indexOf("await requestBranchCreate()")).toBeLessThan(create.indexOf("setModalOpen(true)"));
  expect(moduleSource).toContain('if (policyStatus !== "ready") return false');
  expect(functionBody(moduleSource, "openOcrReview", "function closeBillModal")).toContain(
    "await refreshPolicyBeforeOpeningBill()",
  );
  expect(functionBody(moduleSource, "openEdit", "function openView")).toContain(
    "await refreshPolicyBeforeOpeningBill()",
  );
});

test("a failed policy confirmation refreshes authoritative management state once", () => {
  const confirmationHandler = functionBody(
    policyPanelSource,
    "confirmAction",
    "if (loading)",
  );
  expect(confirmationHandler.match(/await policy\.refetch\(\)/g)).toHaveLength(1);
});

test("auto-reset lock patches and refreshes management state without periodic polling", () => {
  const start = policyHookSource.indexOf("const savePriceAllowanceAutoResetLock");
  const end = policyHookSource.indexOf("\n\n  return {", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  const lockMutation = policyHookSource.slice(start, end);
  expect(lockMutation).toContain("queryClient.setQueryData<GroupsResponse>");
  expect(lockMutation).toContain("priceAllowanceAutoResetLocked: data.locked");
  expect(lockMutation).not.toContain("invalidatePolicyQueries");
  expect(lockMutation).toContain("await queryClient.invalidateQueries");
  expect(policyHookSource).toContain("refetchInterval: false");
  expect(policyHookSource).toContain('refetchOnMount: "always"');
  expect(policyHookSource).toContain('refetchOnWindowFocus: "always"');
});

test("lock failures refetch once and unlock confirmation retains a stable target", () => {
  const lockHandler = functionBody(
    policyPanelSource,
    "changeAutoResetLock",
    "\n  return (",
  );
  expect(lockHandler.match(/await policy\.refetch\(\)/g)).toHaveLength(1);
  expect(lockHandler).toContain('setConfirmation({ kind: "autoResetUnlock", target })');
  expect(policyPanelSource).toContain('groupId: group.id');
  expect(policyPanelSource).toContain("lockInput(confirmation.target, false)");
});

function controlsRefreshHarness(refreshUpdatesTimestamp = false) {
  const previous: unknown[][] = [];
  let effectIndex = 0, pending: (() => void)[] = [];
  let groupReads = 0, controlReads = 0, groupRevision = 1, online = true;
  const controls = { data: { priceRuleRevision: 2, adminAllowance: 1.5 },
    dataUpdatedAt: 100, refetch: async () => {
      controlReads++;
      if (refreshUpdatesTimestamp) controls.dataUpdatedAt++;
    }, error: null };
  const refetchGroups = async () => { groupReads++; return { error: new Error("temporary group failure") }; };
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberApprovalControls")>(
    "src/hooks/useRubberApprovalControls.ts", purchaseContextDependencies({
      react: { useEffect: (effect: () => void, deps: unknown[]) => {
        const prior = previous[effectIndex];
        if (!prior || deps.some((value, index) => !Object.is(value, prior[index]))) pending.push(effect);
        previous[effectIndex++] = deps;
      } },
      "@tanstack/react-query": { useQuery: () => controls, useMutation: () => ({}), useQueryClient: () => ({}) },
      "@/lib/auth-fetch": { authFetch: async () => Response.json({}) },
      "@/lib/rubber-bills/approval": {}, "@/hooks/useRubberBillApprovals": {},
      "@/lib/connectivity": { getConnectivitySnapshot: () => true },
    }),
  );
  return { controls, groupReads: () => groupReads, controlReads: () => controlReads,
    render(nextRevision = groupRevision, connected = online) {
      groupRevision = nextRevision; online = connected;
      effectIndex = 0;
      const value = hook.useRubberApprovalControls("owner", online, groupRevision, refetchGroups);
      const effects = pending; pending = []; effects.forEach(effect => effect());
      return value;
    } };
}

test("a successful controls poll retries a failed group refresh without looping on unchanged renders", () => {
  const h = controlsRefreshHarness();
  expect(h.render().currentAllowance).toBeUndefined();
  expect(h.groupReads()).toBe(1);
  h.render();
  expect(h.groupReads()).toBe(1);
  // The next 15-second poll returns the same rule version after the temporary failure.
  h.controls.dataUpdatedAt = 200;
  h.render();
  expect(h.groupReads()).toBe(2);
  expect(h.render(2).currentAllowance).toBe(1.5);
  h.controls.dataUpdatedAt = 300;
  h.render(2);
  expect(h.groupReads()).toBe(2);
  h.render(1, false);
  expect(h.groupReads()).toBe(2);
});

test("groups ahead of controls trigger one immediate refresh and then wait for scheduled polling", () => {
  const h = controlsRefreshHarness();
  h.controls.data.priceRuleRevision = 1;
  expect(h.render(2).currentAllowance).toBeUndefined();
  expect(h.controlReads()).toBe(1);
  h.render(2);
  expect(h.controlReads()).toBe(1);
  h.controls.dataUpdatedAt = 200;
  h.render(2);
  expect(h.controlReads()).toBe(1);
  h.controls.data.priceRuleRevision = 2;
  h.controls.dataUpdatedAt = 300;
  expect(h.render(2).currentAllowance).toBe(1.5);
  expect(h.controlReads()).toBe(1);
});

test("a controls refresh that returns an older valid version cannot trigger itself repeatedly", () => {
  const h = controlsRefreshHarness(true);
  h.controls.data.priceRuleRevision = 1;
  expect(h.render(2).currentAllowance).toBeUndefined();
  for (let n = 0; n < 8; n++) h.render(2);
  expect(h.controlReads()).toBe(1);
  h.controls.dataUpdatedAt += 100; // A scheduled poll already fetched controls.
  h.render(2);
  expect(h.controlReads()).toBe(1);
});

test("an immediate controls refresh stops after the response catches up or the page goes offline", () => {
  const h = controlsRefreshHarness(true);
  h.controls.data.priceRuleRevision = 1;
  h.render(2);
  expect(h.controlReads()).toBe(1);
  h.controls.data.priceRuleRevision = 2;
  expect(h.render(2).currentAllowance).toBe(1.5);
  expect(h.controlReads()).toBe(1);
  h.controls.data.priceRuleRevision = 1;
  expect(h.render(2, false).currentAllowance).toBeUndefined();
  expect(h.controlReads()).toBe(1);
});

const validPolicy = {
  locationId: "71000000-0000-4000-8000-000000000021", groupId: null,
  ruleSource: "ungrouped", editWindowMinutes: 30, centralPrice: 42,
  priceAllowance: 1, effectivePriceCap: 43, priceRuleRevision: 1,
  nonCurrentDateRequiresApproval: false,
};

async function policyQuery(response: Response) {
  let queryFn: () => Promise<unknown> = async () => { throw new Error("query not registered"); };
  const hook = loadSourceModule<{ useRubberBillApprovals: (input: { locationId: string; ownerUserId: string }) => unknown }>(
    "src/hooks/useRubberBillApprovals.ts", purchaseContextDependencies({
      react: { useState: (initial: () => unknown) => [initial(), () => {}], useEffect: () => {} },
      "@tanstack/react-query": {
        useQueryClient: () => ({}), useMutation: () => ({}),
        useQuery: (options: { queryFn: () => Promise<unknown> }) => { queryFn = options.queryFn; return {}; },
      },
      "@/lib/auth-fetch": { authFetch: async () => response },
      "@/hooks/useActionableBadges": {}, "@/lib/idb-queue": {},
      "@/lib/rubber-bills/feed-cache": {},
    }),
  );
  hook.useRubberBillApprovals({ locationId: validPolicy.locationId, ownerUserId: "owner" });
  return queryFn();
}

test("the client accepts valid current-branch policy", async () => {
  await expect(policyQuery(Response.json(validPolicy))).resolves.toEqual(validPolicy);
});

for (const [name, body] of [
  ["empty policy", {}],
  ["another branch", { ...validPolicy, locationId: "71000000-0000-4000-8000-000000000022" }],
  ["inconsistent price cap", { ...validPolicy, effectivePriceCap: 99 }],
] as const) {
  test(`the client rejects HTTP 200 with ${name} before releasing the save gate`, async () => {
    await expect(policyQuery(Response.json(body))).rejects.toThrow("รูปแบบ");
  });
}

test("the client rejects HTTP 200 HTML instead of treating it as an empty policy", async () => {
  await expect(policyQuery(new Response("<html>unavailable</html>"))).rejects.toThrow("รูปแบบ");
});

test("a null failed policy response uses the public load error", async () => {
  await expect(policyQuery(Response.json(null, { status: 503 }))).rejects.toThrow("โหลดกติกาอนุมัติไม่สำเร็จ");
});
