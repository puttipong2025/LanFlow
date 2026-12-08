import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";
import { DEFAULT_RUBBER_WEIGHT_ALERT_CONFIG } from "../src/lib/lanflow/rubber-weight-alert";

const id = "7d000000-0000-4000-8000-000000000001";
const auditId = "7d000000-0000-4000-8000-000000000011";

function selfNameRoute(data: unknown, error: unknown = null) {
  const calls: unknown[] = [];
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/admin/self-name/route")>("src/app/api/lanflow/admin/self-name/route.ts", {
    "@/lib/server/auth": { requireRole: async () => ({ ok: true, auth: { sub: id, role: "super_admin" }, supabase: {
      rpc: async (_name: string, args: unknown) => { calls.push(args); return { data, error }; },
    } }) },
  });
  return { calls, send: (name: string) => route.PATCH(new Request("http://local", { method: "PATCH", body: JSON.stringify({ name }) }) as never) };
}

for (const name of ["bad\u0000name", "bad\ud800name", "bad\udfffname"]) {
  test(`self-name rejects PostgreSQL-incompatible input ${JSON.stringify(name)} before RPC`, async () => {
    const f = selfNameRoute(null, { code: "22P05", message: "unsupported Unicode escape sequence" });
    expect((await f.send(name)).status).toBe(400);
    expect(f.calls).toEqual([]);
  });
}

for (const name of ["Other name", "", " ", "x".repeat(101)]) {
  test(`self-name rejects inconsistent successful name ${JSON.stringify(name)}`, async () => {
    const f = selfNameRoute({ id, name, auditId });
    expect((await f.send("Requested name")).status).toBe(503);
  });
}

test("self-name valid acknowledgement still succeeds", async () => {
  const f = selfNameRoute({ id, name: "Requested name", auditId });
  expect((await f.send("Requested name")).status).toBe(200);
});

for (const [input, expected] of [["  Requested \n name  ", "Requested name"], ["ผู้ดูแลระบบ", "ผู้ดูแลระบบ"], ["😀".repeat(100), "😀".repeat(100)]]) {
  test(`self-name normalizes and accepts valid input with ${Array.from(expected).length} code points`, async () => {
    const f = selfNameRoute({ id, name: expected, auditId });
    expect((await f.send(input)).status).toBe(200);
    expect(f.calls).toEqual([{ p_name: expected }]);
  });
}

for (const name of ["", " \t\n ", "x".repeat(101), "😀".repeat(101), "x".repeat(20_000)]) {
  test(`self-name rejects empty or overlong input with ${name.length} code units before RPC`, async () => {
    const f = selfNameRoute(null);
    expect((await f.send(name)).status).toBe(400);
    expect(f.calls).toEqual([]);
  });
}

for (const cp of [28, 29, 30, 31, 133]) test(`self-name normalizes PostgreSQL whitespace U+${cp.toString(16)}`, async () => {
  const f = selfNameRoute({ id, name: "Requested name", auditId });
  const separator = String.fromCodePoint(cp);
  expect((await f.send(`${separator}Requested${separator}name${separator}`)).status).toBe(200);
  expect(f.calls).toEqual([{ p_name: "Requested name" }]);
});

type Node = { type: unknown; props: Record<string, unknown> };
function elements(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const node = value as Node;
  return [node, ...elements(node.props.children)];
}

function hooks() {
  const states: unknown[] = [], refs: { current: unknown }[] = [];
  let si = 0, ri = 0;
  return {
    reset: () => { si = 0; ri = 0; },
    react: {
      useState: (initial: unknown) => {
        const index = si++;
        if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial;
        return [states[index], (value: unknown) => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
      },
      useRef: (initial: unknown) => refs[ri++] ?? (refs[ri - 1] = { current: initial }),
      useEffect: () => {}, useMemo: (fn: () => unknown) => fn(),
    },
  };
}

const jsx = (type: unknown, props: Node["props"]) => ({ type, props });

for (const name of ["a".repeat(100), "😀".repeat(100), "a".repeat(101), "😀".repeat(101)]) {
  test(`name form enforces 100 code points for ${name.length} UTF-16 units`, async () => {
    const h = hooks(), requests: string[] = [], saved: string[] = [];
    const module = loadSourceModule<typeof import("../src/components/admin/SuperAdminNameForm")>("src/components/admin/SuperAdminNameForm.tsx", {
      react: h.react, "react/jsx-runtime": { jsx, jsxs: jsx },
      "@/lib/auth-fetch": { authFetch: async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)); requests.push(body.name);
        return Response.json({ id, name: body.name, auditId });
      } },
    });
    const render = () => {
      h.reset();
      return module.SuperAdminNameForm({ userId: id, name: "Original", busy: false, onBusyChange: () => {}, onSaved: name => saved.push(name) }) as unknown as Node;
    };
    const input = elements(render()).find(node => node.type === "input")!;
    (input.props.onChange as (event: unknown) => void)({ target: { value: name } });
    await (render().props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault: () => {} });
    const expected = Array.from(name).length <= 100 ? [name] : [];
    expect(requests).toEqual(expected);
    expect(saved).toEqual(expected);
  });
}

for (const response of [
  { id, name: "Other", auditId }, { id: auditId, name: "New name", auditId }, { id, name: "New name" },
]) test(`name form does not accept invalid HTTP 200 ${JSON.stringify(response)}`, async () => {
  const h = hooks(), saved: string[] = [];
  const module = loadSourceModule<typeof import("../src/components/admin/SuperAdminNameForm")>("src/components/admin/SuperAdminNameForm.tsx", {
    react: h.react, "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/lib/auth-fetch": { authFetch: async () => Response.json(response) },
  });
  const render = () => {
    h.reset();
    return module.SuperAdminNameForm({ userId: id, name: "Original", busy: false, onBusyChange: () => {}, onSaved: name => saved.push(name) }) as unknown as Node;
  };
  const input = elements(render()).find(node => node.type === "input")!;
  (input.props.onChange as (event: unknown) => void)({ target: { value: "New name" } });
  await (render().props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault: () => {} });
  expect(saved).toEqual([]);
  expect(elements(render()).some(node => node.props.role === "alert")).toBe(true);
});

test("self-name pending save locks the containing modal until settled", async () => {
  let active = hooks();
  let release!: (value: unknown) => void;
  const held = new Promise(resolve => { release = resolve; });
  const noop = () => undefined;
  const dependencies: Record<string, unknown> = {
    react: new Proxy({}, { get: (_target, key) => active.react[key as keyof typeof active.react] }),
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/lib/auth-fetch": { authFetch: () => held },
    "@/components/shared/ModalShell": { ModalShell: noop },
    "@/hooks/useBrowserApprovals": { useBrowserApprovals: () => ({ users: [], total: 0, refresh: noop }) },
  };
  for (const name of ["HistoryRetentionSettings", "BranchConfirmationSettings", "ThresholdAlertSettings", "AccountSecurityControls", "BrowserApprovalActions", "RubberBillIssuers"]) {
    dependencies[`@/components/admin/${name}`] = { [name]: noop };
  }
  dependencies["./SuperAdminNameForm"] = loadSourceModule("src/components/admin/SuperAdminNameForm.tsx", dependencies);
  const module = loadSourceModule<typeof import("../src/components/admin/AdminContent")>("src/components/admin/AdminContent.tsx", dependencies);
  const profile = { id, name: "Original", phone: "0897000031", role: "super_admin" as const, isActive: true, locationIds: [] };
  const rootHooks = active;
  const renderRoot = () => {
    active = rootHooks; active.reset();
    return module.AdminContent({ locations: [], users: [profile], profile, loading: false, updatingUserId: null,
      canManageSystem: true, canManagePermissions: true, confirmationMinutes: 15,
      rubberWeightAlertConfig: DEFAULT_RUBBER_WEIGHT_ALERT_CONFIG,
      onCreateUser: async () => true, onCreateLocation: async () => true, onSaveProfile: async () => true,
      onResetPassword: async () => true, onLoadCurrentPassword: async () => ({ available: false }),
      onToggleMasterData: () => undefined, onToggleRole: noop, onToggleStatus: noop, onToggleSystemManager: noop, onToggleMoneyTransfer: noop,
      onToggleTimePayroll: noop, onToggleRubberExports: noop, onToggleRubberApprovals: noop, onRubberWeightAlertSaved: noop,
    });
  };
  const manage = elements(renderRoot()).find(node => node.type === "button" && elements(node.props.children).some(child => typeof child.type === "function" && (child.type as { name: string }).name === "Settings"));
  // Select the table's manage button by its explicit text, regardless of icon implementation.
  const button = manage ?? elements(renderRoot()).find(node => node.type === "button" && Array.isArray(node.props.children) && node.props.children.includes("จัดการ"));
  expect(button).toBeTruthy();
  (button!.props.onClick as () => void)();
  const modal = elements(renderRoot()).find(node => typeof node.type === "function" && node.type.name === "ManageUserModal")!;
  expect(modal).toBeTruthy();
  const modalHooks = hooks();
  const renderModal = () => { active = modalHooks; active.reset(); return (modal.type as (props: unknown) => Node)(modal.props); };
  const formNode = elements(renderModal()).find(node => typeof node.type === "function" && node.type.name === "SuperAdminNameForm")!;
  const formHooks = hooks();
  const renderForm = () => { active = formHooks; active.reset(); return (formNode.type as (props: unknown) => Node)(formNode.props); };
  const input = elements(renderForm()).find(node => node.type === "input")!;
  (input.props.onChange as (event: unknown) => void)({ target: { value: "New name" } });
  const form = renderForm();
  const saving = (form.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault: noop });
  try {
    expect(renderModal().props.closeDisabled).toBe(true);
  } finally {
    release(Response.json({ id, name: "New name", auditId }));
    await saving;
  }
  expect(renderModal().props.closeDisabled).toBe(false);
});
