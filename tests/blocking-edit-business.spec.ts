import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function billEditor(overrides: Record<string, unknown> = {}) {
  const source = readFileSync("src/components/rubber-bills/RubberBillsModule.tsx", "utf8");
  const handler = source.slice(source.indexOf("  async function openEdit("), source.indexOf("  function openView("));
  const errors: string[] = [], opened: boolean[] = [];
  const navigationScopeRef = { current: 1 };
  const compiled = ts.transpileModule(`${handler}\nglobalThis.edit = openEdit;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const context = {
    runBlockingEdit: (action: (signal: AbortSignal) => Promise<unknown>) => action(new AbortController().signal),
    getActionBlockReason: () => null,
    getPendingSubmissionBlockReason: async () => null,
    refreshPolicyBeforeOpeningBill: async () => true,
    setOcrReviewItem: () => {}, setEditingBill: () => {},
    setModalOpen: (value: boolean) => opened.push(value), navigationScopeRef,
    toast: { error: (message: string) => errors.push(message) }, Error,
    ...overrides,
  };
  runInNewContext(compiled, context);
  return { edit: (context as typeof context & { edit: (bill: { id: string }) => Promise<void> }).edit, errors, opened, navigationScopeRef };
}

test("bill edit reports a failed local precheck without an unhandled rejection", async () => {
  const editor = billEditor({ getPendingSubmissionBlockReason: async () => { throw new Error("อ่านคิวไม่ได้"); } });
  await editor.edit({ id: "bill" });
  expect(editor.errors).toEqual(["อ่านคิวไม่ได้"]);
  expect(editor.opened).toEqual([]);
});

test("bill edit opens normally when checks succeed in the same scope", async () => {
  const editor = billEditor();
  await editor.edit({ id: "bill" });
  expect(editor.opened).toEqual([true]);
  expect(editor.errors).toEqual([]);
});

test("bill edit cannot open a late form after its navigation scope changes", async () => {
  let release!: (value: boolean) => void;
  const editor = billEditor({ refreshPolicyBeforeOpeningBill: () => new Promise<boolean>(resolve => { release = resolve; }) });
  const pending = editor.edit({ id: "bill" });
  await expect.poll(() => typeof release).toBe("function");
  editor.navigationScopeRef.current++;
  release(true);
  await pending;
  expect(editor.opened).toEqual([]);
});

test("a timed-out bill edit cannot open its form when policy eventually finishes", async () => {
  const controller = new AbortController();
  let release!: (value: boolean) => void;
  const editor = billEditor({
    runBlockingEdit: (action: (signal: AbortSignal) => Promise<unknown>) => action(controller.signal),
    refreshPolicyBeforeOpeningBill: () => new Promise<boolean>(resolve => { release = resolve; }),
  });
  const pending = editor.edit({ id: "bill" });
  await expect.poll(() => typeof release).toBe("function");
  controller.abort();
  release(true);
  await pending;
  expect(editor.opened).toEqual([]);
});

test("a timed-out local precheck cannot start a new policy read", async () => {
  const controller = new AbortController();
  let release!: (value: null) => void;
  let policyReads = 0;
  const editor = billEditor({
    runBlockingEdit: (action: (signal: AbortSignal) => Promise<unknown>) => action(controller.signal),
    getPendingSubmissionBlockReason: () => new Promise<null>(resolve => { release = resolve; }),
    refreshPolicyBeforeOpeningBill: async () => { policyReads++; return true; },
  });
  const pending = editor.edit({ id: "bill" });
  controller.abort();
  release(null);
  await pending;
  expect(policyReads).toBe(0);
  expect(editor.opened).toEqual([]);
});
