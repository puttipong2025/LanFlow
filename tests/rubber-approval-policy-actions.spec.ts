import { purchaseContextDependencies } from "./helpers/purchase-context";
import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

const locationId = "71000000-0000-4000-8000-000000000021";
type Confirmation = { kind: "central"; value: number; previousValue: number; expectedRevision: number };
type Action = "group" | "editGroup" | "ungrouped" | "confirmation" | "toggle" | "lock";

function panel(action: Action, offlineFailure = false, onlineFailure = false, readFailure = false) {
  const states: unknown[] = [], refs: { current: unknown }[] = [];
  let stateIndex = 0, refIndex = 0, settingsDisabled: boolean | undefined;
  let confirmationState: { busy?: boolean; confirmDisabled?: boolean } | undefined;
  const calls: string[] = [], errors: string[] = [];
  const savedGroups: unknown[] = [];
  type Input = { inputMode?: string; value?: string; onChange?: (event: { target: { value: string } }) => void };
  let inputs: Input[] = [], submit: ((event: { preventDefault: () => void }) => unknown) | undefined;
  let refreshes = 0, release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let invoke: () => void = () => { throw new Error("missing action"); };
  const noop = () => {};
  const alert = () => null, toggle = () => null, lock = () => null;
  const centralConfirmation: Confirmation = { kind: "central", value: 43, previousValue: 42, expectedRevision: 1 };
  states[4] = [locationId]; states[7] = action === "confirmation" ? centralConfirmation : null;
  const editing = action === "editGroup" ? { id: "71000000-0000-4000-8000-000000000031", locationIds: [locationId], priceAllowance: 2.5, revisionNo: 3 } : null;
  states[2] = editing; states[5] = editing ? "2.5" : "";
  states[3] = action === "group" || action === "editGroup"; states[8] = action === "ungrouped";
  states[10] = 1;
  const mutation = async (name: string) => {
    calls.push(name);
    if (offlineFailure) throw new Error("การตั้งค่าบิลยางใช้ได้เมื่อออนไลน์เท่านั้น");
    if (onlineFailure) throw new Error("บันทึกไม่สำเร็จ");
    await held;
  };
  const jsx = (type: unknown, props: { disabled?: boolean; busy?: boolean; confirmDisabled?: boolean; onSubmit?: (event: { preventDefault: () => void }) => unknown; onConfirm?: () => void; onChange?: (value: boolean) => void }) => {
    if (type === noop) settingsDisabled = props.disabled;
    if (type === "input") inputs.push(props as Input);
    if (type === "form" && props.onSubmit) { submit = props.onSubmit; invoke = () => { void props.onSubmit!({ preventDefault: noop }); }; }
    if (type === alert) confirmationState = { busy: props.busy, confirmDisabled: props.confirmDisabled };
    if (type === alert && action === "confirmation") invoke = props.onConfirm!;
    if (type === toggle && action === "toggle") invoke = () => props.onChange!(false);
    if (type === lock && action === "lock") invoke = () => props.onChange!(true);
    return {};
  };
  const module = loadSourceModule<typeof import("../src/components/rubber-bills/RubberApprovalPolicyPanel")>("src/components/rubber-bills/RubberApprovalPolicyPanel.tsx", purchaseContextDependencies({
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: {
      useRef: (initial: unknown) => refs[refIndex++] ?? (refs[refIndex - 1] = { current: initial }),
      useState: (initial: unknown) => { const index = stateIndex++; if (!(index in states)) states[index] = initial; return [states[index], (value: unknown) => { states[index] = typeof value === "function" ? value(states[index]) : value; }]; },
    },
    sonner: { toast: { success: noop, info: noop, error: (message: string) => errors.push(message) } },
    "@/components/shared/AlertDialog": { AlertDialog: alert },
    "@/components/rubber-bills/RubberApprovalSystemSettings": { RubberApprovalSystemSettings: noop },
    "@/components/rubber-bills/RubberAutoResetLockControl": { RubberAutoResetToggleControl: toggle, RubberAutoResetLockControl: lock },
    "@/hooks/useRubberApprovalControls": { useRubberApprovalControls: () => ({ currentAllowance: 1.5 }) },
    "@/hooks/useOnlineStatus": { useOnlineStatus: () => !offlineFailure },
    "@/lib/connectivity": { getConnectivitySnapshot: () => !offlineFailure },
    "@/hooks/useRubberApprovalGroups": {
      RubberMaxPriceAllowanceError: class extends Error {},
      useRubberApprovalGroups: () => ({
        centralPrice: { value: 42, revision: 1, updatedAt: "2026-10-31T00:00:00.000Z" }, maxPriceAllowance: { value: 10 },
        ungroupedDefaults: { editWindowMinutes: 30, priceAllowance: 1, revision: 1, locationIds: [locationId], updatedAt: "2026-10-31T00:00:00.000Z" },
        groups: editing ? [editing] : [], availableLocationIds: [locationId], isSaving: false,
        error: readFailure ? new Error("temporary group read failure") : null,
        createGroup: (input: unknown) => { savedGroups.push(input); return mutation("group"); },
        updateGroup: (input: unknown) => { savedGroups.push(input); return mutation("group"); }, saveUngroupedDefaults: () => mutation("ungrouped"),
        saveCentralPrice: () => mutation("confirmation"), savePriceAllowanceAutoReset: () => mutation("toggle"),
        savePriceAllowanceAutoResetLock: () => mutation("lock"),
        refetch: async () => { refreshes++; await held; return {}; },
      }),
    },
  }), { requestAnimationFrame: noop });
  const render = () => {
    stateIndex = 0; refIndex = 0; settingsDisabled = undefined; inputs = []; submit = undefined;
    module.RubberApprovalPolicyPanel({ locations: [{ id: locationId, name: "Branch", active: true, code: "T" }], locationsLoading: false, locationsError: null, dateRule: null, profile: { id: "owner", role: "super_admin" } });
  };
  render();
  return { invoke: () => invoke(), render, calls, errors, savedGroups, inputs: () => inputs,
    submit: () => submit!({ preventDefault: noop }), refreshes: () => refreshes, settingsDisabled: () => settingsDisabled, confirmationState: () => confirmationState, release };
}

test("a failed policy refresh with cached settings keeps the form mounted and disables writes", () => {
  const form = panel("group", false, false, true);
  try {
    expect(form.settingsDisabled()).toBe(true);
    expect(form.inputs().some(input => input.inputMode === "decimal")).toBe(true);
    expect(form.calls).toEqual([]);
  } finally { form.release(); }
});

test("a policy read error blocks confirmation while keeping the dialog cancellable", () => {
  const form = panel("confirmation", false, false, true);
  try {
    expect(form.confirmationState()).toEqual({ busy: false, confirmDisabled: true });
    form.invoke();
    expect(form.calls).toEqual([]);
  } finally { form.release(); }
});

for (const action of ["group", "editGroup"] as const) {
  test(`${action} exposes an editable price allowance and submits the entered amount`, async () => {
    const form = panel(action);
    try {
      const prices = form.inputs().filter(input => input.inputMode === "decimal");
      expect(prices).toHaveLength(1);
      expect(prices[0].value).toBe(action === "editGroup" ? "2.5" : "");
      prices[0].onChange!({ target: { value: "6.25" } });
      form.render(); form.release(); await form.submit();
      expect(form.calls).toEqual(["group"]);
      expect(form.savedGroups).toEqual([expect.objectContaining({ priceAllowance: 6.25, locationIds: [locationId] })]);
      if (action === "editGroup") expect(form.savedGroups[0]).toEqual(expect.objectContaining({ revisionNo: 3 }));
    } finally { form.release(); }
  });
}

test("ungrouped editor still exposes its separate price input", () => {
  const form = panel("ungrouped");
  expect(form.inputs().filter(input => input.inputMode === "decimal")).toHaveLength(1);
});

for (const value of ["-1", "1.234", "10.01"]) {
  test(`group price input rejects invalid or over-limit amount ${value}`, async () => {
    const form = panel("group");
    form.inputs().find(input => input.inputMode === "decimal")!.onChange!({ target: { value } });
    form.render(); form.release(); await form.submit();
    expect(form.savedGroups).toEqual([]);
    expect(form.errors).toHaveLength(1);
  });
}

test("a blank group price remains zero without requiring a bill edit window", async () => {
  const form = panel("group");
  form.release(); await form.submit();
  expect(form.savedGroups).toEqual([expect.objectContaining({ priceAllowance: 0 })]);
  expect(form.savedGroups[0]).not.toHaveProperty("editWindowMinutes");
});

for (const action of ["group", "ungrouped", "confirmation", "toggle", "lock"] as const) {
  test(`${action} ignores duplicate submissions before mutation state rerenders`, async () => {
    const form = panel(action);
    try {
      form.invoke(); form.invoke();
      expect(form.calls).toEqual([action]);
      form.render(); form.invoke();
      expect(form.calls).toEqual([action]);
    } finally { form.release(); await new Promise(resolve => setTimeout(resolve, 0)); }
  });
  test(`${action} reports an offline save failure without awaiting a paused read`, async () => {
    const form = panel(action, true);
    try {
      form.invoke();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(form.errors).toEqual(["การตั้งค่าบิลยางใช้ได้เมื่อออนไลน์เท่านั้น"]);
      expect(form.refreshes()).toBe(0);
    } finally { form.release(); await new Promise(resolve => setTimeout(resolve, 0)); }
  });
}

test("a completed settings action releases its immediate lock for the next action", async () => {
  const form = panel("toggle");
  form.invoke(); form.release();
  await new Promise(resolve => setTimeout(resolve, 0));
  form.render(); form.invoke();
  expect(form.calls).toEqual(["toggle", "toggle"]);
});

test("online failures still refresh authoritative data before reporting the error", async () => {
  const form = panel("confirmation", false, true);
  form.invoke();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(form.refreshes()).toBe(1);
  expect(form.errors).toEqual([]);
  form.release();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(form.errors).toEqual(["บันทึกไม่สำเร็จ"]);
});

test("an offline failure releases its lock for a deliberate retry", async () => {
  const form = panel("toggle", true);
  try {
    form.invoke();
    await new Promise(resolve => setTimeout(resolve, 0));
    form.render(); form.invoke();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(form.calls).toEqual(["toggle", "toggle"]);
    expect(form.errors).toHaveLength(2);
  } finally { form.release(); await new Promise(resolve => setTimeout(resolve, 0)); }
});
