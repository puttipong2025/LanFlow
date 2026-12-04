import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { purchaseContextDependencies } from "./helpers/purchase-context";
import type { PurchaseProduct } from "../src/lib/purchase-product";

type Operation = "create" | "verify" | "revert";
function harness(product: PurchaseProduct, failure: "none" | "read" | "write" = "none") {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const refs: Array<{ current: unknown }> = [], reads: string[] = [], writes: string[] = [], errors: unknown[] = [];
  const invalidations: unknown[] = [], availableChanges: unknown[] = [];
  let refIndex = 0, stateIndex = 0;
  const { useRubberExports } = loadSourceModule<typeof import("../src/hooks/useRubberExports")>("src/hooks/useRubberExports.ts",
    purchaseContextDependencies({
      react: {
        useRef: (current: unknown) => refs[refIndex++] ?? (refs[refIndex - 1] = { current }),
        useState: (value: unknown) => { const index = stateIndex++; return [value, (next: unknown) => {
          if (index === 6) errors.push(next); if (index === 2) availableChanges.push(next);
        }]; },
        useCallback: (callback: unknown) => callback, useEffect: () => {},
      },
      "@tanstack/react-query": { useQueryClient: () => ({ invalidateQueries: async (...args: unknown[]) => { invalidations.push(args); } }) },
      "@/hooks/useActionableBadges": { ACTIONABLE_BADGES_QUERY_KEY: "badges" },
      "@/lib/auth-fetch": {
        authFetch: async (url: string, init?: RequestInit) => {
          if (init?.method && init.method !== "GET") {
            writes.push(url); await gate;
            return failure === "write" ? Response.json({ error: "write denied" }, { status: 403 })
              : Response.json({ id: "export", exportNo: "REX-ACK" }, { status: 201 });
          }
          reads.push(url);
          return failure === "read" ? Response.json({ error: "list unavailable" }, { status: 503 })
            : Response.json({ exports: [], permissions: {}, hasMore: false, nextCursor: null });
        },
        assertApiResponse: async (response: Response) => { if (!response.ok) throw new Error((await response.json()).error); },
      },
    }, product));
  function Render(branch = "branch-a", view: "active" | "history" = "active", search = "", subfilter = "all") {
    refIndex = 0; stateIndex = 0;
    return useRubberExports(branch, true, view, search, subfilter);
  }
  const api = Render();
  function begin(operation: Operation) {
    return operation === "create" ? api.create(["bill"])
      : operation === "verify" ? api.verify("export", "external", { currentWeight: 100, workRate: 1, otherOperatingCost: 0 })
      : api.revertVerification("export");
  }
  return { api, render: Render, begin, release, reads, writes, refs, invalidations, errors, availableChanges };
}

for (const product of ["rubber", "cassava", "dried_cassava"] as const) {
  for (const operation of ["create", "verify", "revert"] as const) {
    for (const scope of ["branch", "view", "search", "subfilter"] as const) {
      test(`${product} acknowledged ${operation} cannot cancel a current ${scope} list`, async () => {
        const f = harness(product), pending = f.begin(operation);
        f.render(scope === "branch" ? "branch-b" : "branch-a", scope === "view" ? "history" : "active",
          scope === "search" ? "REX-search" : "", scope === "subfilter" ? "draft" : "all");
        const controller = new AbortController();
        const listRef = f.refs.find(ref => ref.current === null && f.refs.indexOf(ref) > 2)!;
        listRef.current = controller;
        f.release(); await pending;
        expect(controller.signal.aborted).toBe(false);
        expect(f.writes).toHaveLength(1); expect(f.reads).toHaveLength(0);
        expect(f.availableChanges).toHaveLength(0);
        expect(f.invalidations).toHaveLength(1);
      });
    }
    test(`${product} same-scope ${operation} still reloads after acknowledgment`, async () => {
      const f = harness(product), pending = f.begin(operation); f.release();
      const result = await pending;
      expect(f.reads).toHaveLength(1); expect(f.invalidations).toHaveLength(1);
      if (operation === "create") expect(result).toEqual({ id: "export", exportNo: "REX-ACK" });
    });
    test(`${product} rejected ${operation} cannot refresh the list`, async () => {
      const f = harness(product, "write"), pending = f.begin(operation); f.release();
      await expect(Promise.resolve(pending)).rejects.toThrow("write denied");
      expect(f.reads).toHaveLength(0); expect(f.invalidations).toHaveLength(0);
    });
    test(`${product} read failure after ${operation} cannot turn an acknowledged write into rejection`, async () => {
      const f = harness(product, "read"), pending = f.begin(operation); f.release();
      const result = await pending;
      expect(f.writes).toHaveLength(1); expect(f.reads).toHaveLength(1);
      expect(f.errors).toContain("list unavailable");
      if (operation === "create") expect(result).toEqual({ id: "export", exportNo: "REX-ACK" });
    });
  }
  for (const scope of ["branch", "view"] as const) {
    test(`${product} retained reload callback cannot cancel current ${scope} request`, async () => {
      const f = harness(product);
      f.render(scope === "branch" ? "branch-b" : "branch-a", scope === "view" ? "history" : "active");
      const controller = new AbortController(); f.refs[4].current = controller;
      expect(await f.api.reload()).toBe(false);
      expect(controller.signal.aborted).toBe(false); expect(f.reads).toHaveLength(0);
    });
  }
}
