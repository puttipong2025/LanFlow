import { purchaseContextDependencies } from "./helpers/purchase-context";
import { expect, test } from "@playwright/test";
import { IDBFactory } from "fake-indexeddb";
import * as idb from "../src/lib/idb-core";
import * as queue from "../src/lib/idb-queue";
import * as completion from "../src/lib/rubber-bills/complete-command";
import { mergeRubberBillLocalEvents, rubberBillFromSyncEvent } from "../src/lib/rubber-bills/local-feed";
import { loadSourceModule } from "./helpers/load-source-module";
import type { RubberQueueRow } from "../src/lib/rubber-bills/central-queue-contract";
import { getPendingServerActionBlockReason } from "../src/lib/record-action-locks";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { RubberBill } from "../src/types";
import { invalidateMoneyFlowLocation } from "../src/lib/money-flow/invalidation";
import { moneyFlowQueryKeys } from "../src/lib/money-flow/query-keys";
import { parseFscSettings } from "../src/lib/rubber-bills/fsc-settings";
import { DEFAULT_FSC_NOTICE } from "../src/lib/rubber-bills/fsc-purchase";
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "node:http";
import { NextResponse } from "next/server";

const owner = "ad000000-0000-4000-8000-000000000001";
const branch = "ad000000-0000-4000-8000-000000000002";
const otherBranch = "ad000000-0000-4000-8000-000000000003";
const server = "ad000000-0000-4000-8000-000000000004";
test.beforeEach(() => {
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() });
  Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
});

async function fixture(locationId = branch): Promise<queue.SyncEvent> {
  const commandId = crypto.randomUUID();
  const event: queue.SyncEvent = { id: crypto.randomUUID(), entity: "rubber_bills", ownerUserId: owner,
    locationId, operation: "create", timestamp: Date.now(), status: "pending", payload: {
      centralQueue: true, background: true, actorUserId: owner, contractVersion: 2, commandId, idempotencyKey: commandId,
      expectedQueueVersion: 0, expectedCommandGeneration: 0, expectedRevisionNo: 0, operation: "create", locationId,
      billDate: "2026-10-28", localBillNo: "L-CENTRAL", customerName: "Fixture", acidPackCount: 0, items: [],
      clientCreatedAt: "2026-10-28T00:00:00Z", clientRecordedAt: "2026-10-28T00:00:00Z",
    } };
  event.payload.clientTempId = event.id;
  event.queueId = await queue.enqueueSyncEvent(event);
  return event;
}

for (const product of [undefined, "cassava", "dried_cassava"] as const) for (const numbered of [false, true]) {
test(`real HTTP Route rejection stops admission retries and manual retry preserves the selected command (${product ?? "rubber"}, numbered=${numbered})`, async () => {
  const event = await fixture();
  if (product) event.payload.productType = product;
  if (numbered) event.payload.billNumbering = { version: 1, issuerId: owner, date: "2026-12-24", sequence: 1 };
  await queue.updateSyncEvent(event);
  const other = await fixture(otherBranch);
  await queue.updateSyncEvent({ ...other, status: "failed", nextAttemptAt: Number.MAX_SAFE_INTEGER } as queue.SyncEvent);
  let permitted = false, submissions = 0;
  const api = loadSourceModule<typeof import("../src/app/api/lanflow/rubber-bills/queue/route")>(
    "src/app/api/lanflow/rubber-bills/queue/route.ts", {
      "next/server": { NextResponse, after: () => {} },
      "@/lib/server/rubber-queue-immediate": { processRubberQueueImmediately: async () => false },
      "@/lib/server/auth": { requireAuth: async () => ({ ok: true, auth: { sub: owner }, supabase: {
        rpc: async (name: string) => {
          if (name === "get_rubber_queue") return { data: null, error: null, status: 200 };
          submissions++;
          return permitted ? { data: { ...row(event), ...(product ? { productType: product } : {}) }, error: null, status: 200 }
            : { error: { code: "P0001", message: "PURCHASE_CORRECTION_FORBIDDEN: private" }, status: 400 };
        },
      } }) },
    });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const request = new Request(`http://localhost${req.url}`, { method: req.method,
      headers: req.headers as HeadersInit, ...(req.method === "POST" ? { body: Buffer.concat(chunks) } : {}) });
    const response = await (req.method === "POST" ? api.POST(request) : api.GET(request));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  let validSession = true;
  const sync = runner((url, init) => fetch(`http://127.0.0.1:${address.port}${url}`, init), async () => validSession);
  const retry = loadSourceModule<typeof import("../src/hooks/usePerRecordSyncRetry")>("src/hooks/usePerRecordSyncRetry.ts", {
    "@tanstack/react-query": { useQueryClient: () => client, useMutation: (options: unknown) => ({ mutateAsync:
      (options as { mutationFn: unknown }).mutationFn }) },
    "@/lib/idb-queue": queue, "@/lib/auth-fetch": { canSyncCurrentSession: async () => validSession },
    "@/lib/rubber-bills/central-sync": sync,
    "@/hooks/useIncomeExpense": {}, "@/lib/income-expense/background-sync": {},
  }).usePerRecordSyncRetry(branch, owner);
  try {
    await sync.runRubberCentralQueue(client, owner);
    const [failed] = await queue.getPendingEvents(event);
    expect(failed).toMatchObject({ status: "failed", failureHttpStatus: 403,
      failureCode: "PURCHASE_CORRECTION_FORBIDDEN", serverSubmissionAttempted: false, payload: event.payload });
    expect(rubberBillFromSyncEvent(failed, owner)).toMatchObject({ canCorrectSyncFailure: false, canDiscardSyncFailure: false });
    await sync.runRubberCentralQueue(client, owner, true);
    expect(submissions).toBe(1);
    validSession = false;
    expect(await retry.retrySyncEvent({ entity: "rubber_bills", id: event.id }).catch((error: Error) => error.message)).toContain("สิทธิ์");
    expect((await queue.getPendingEvents(event))[0]).toEqual(failed);
    validSession = true;
    await retry.retrySyncEvent({ entity: "rubber_bills", id: event.id });
    expect(submissions).toBe(2);
    expect((await queue.getPendingEvents(event))[0].status).toBe("failed");
    permitted = true;
    await retry.retrySyncEvent({ entity: "rubber_bills", id: event.id });
    expect(submissions).toBe(3);
    expect((await queue.getPendingEvents(event))[0]).toMatchObject({ centralAccepted: true, status: "pending", payload: event.payload });
    expect((await queue.getPendingEvents(other))[0].status).toBe("failed");
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
}

for (const variant of ["valid", "uppercase", "command", "client", "operation", "owner", "branch", "product", "accepted", "stale", "account", "scope", "status"]) {
  test(`permission rejection reconciles only the current unaccepted scoped snapshot (${variant})`, async () => {
    const event = await fixture();
    if (variant === "accepted") await queue.updateSyncEvent({ ...event, centralAccepted: true });
    let current = true;
    const sync = runner(async () => {
      if (variant === "stale") {
        const [saved] = await queue.getPendingEvents(event);
        await queue.updateSyncEvent({ ...saved, payload: { ...saved.payload, commandId: crypto.randomUUID() } });
      }
      current = false;
      return Response.json({ status: "failed", errorCode: "PURCHASE_CORRECTION_FORBIDDEN",
        commandId: variant === "command" ? crypto.randomUUID() : variant === "uppercase" ? event.payload.commandId.toUpperCase() : event.payload.commandId,
        clientTempId: variant === "client" ? "other" : event.id,
        operation: variant === "operation" ? "delete" : event.operation,
        actorUserId: variant === "owner" ? server : owner, locationId: variant === "branch" ? otherBranch : branch,
        productType: variant === "product" ? "cassava" : "rubber",
      }, { status: variant === "status" ? 503 : 403 });
    }, async (_owner?: string, location?: string) => current || (variant !== "account" && (variant !== "scope" || !location)));
    await sync.runRubberCentralQueue(client, owner);
    const [saved] = await queue.getPendingEvents(event);
    expect(saved.status).toBe(["valid", "uppercase"].includes(variant) ? "failed" : "pending");
    if (variant === "accepted") expect(saved.centralAccepted).toBe(true);
    if (variant === "stale") expect(saved.payload.commandId).not.toBe(event.payload.commandId);
  });
}

test("pending rows keep edits locked and allow deletion only before a new bill starts sending", async () => {
  const event = await fixture();
  const { RubberBillsTable } = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillsTable")>(
    "src/components/rubber-bills/RubberBillsTable.tsx", purchaseContextDependencies({}));
  type Element = { props: { children?: unknown; disabled?: boolean; onClick?: unknown; className?: string } };
  function nodes(value: unknown): Element[] {
    if (Array.isArray(value)) return value.flatMap(nodes);
    if (!value || typeof value !== "object" || !("props" in value)) return [];
    const element = value as Element;
    return [element, ...nodes(element.props.children)];
  }
  const noop = () => {};
  const edit = () => {}, remove = () => {};
  for (const operation of ["create", "update", "delete"] as const) {
    for (const attempted of [false, true, false]) {
      const pendingEvent = { ...event, operation, serverSubmissionAttempted: attempted,
        serverId: operation === "create" ? undefined : server, serverBillNo: operation === "create" ? undefined : "S-1" };
      const draft = rubberBillFromSyncEvent(pendingEvent, owner)!;
      const confirmed = { ...draft, id: server, serverBillNo: "S-1", syncStatus: "synced" as const, serverSubmissionAttempted: false };
      const [projected] = mergeRubberBillLocalEvents(operation === "create" ? [] : [confirmed], [pendingEvent], owner);
      const render = (bill: typeof draft) => nodes(RubberBillsTable({ bills: [bill], page: 1, pageSize: 50,
        onPageChange: noop, onView: noop, onEdit: edit, onDelete: remove,
        onPrint: noop, onRetry: noop, onDiscardLocal: noop, onOpenOcrSourceImage: noop,
        retryDisabled: false, discardDisabled: false,
        getActionBlockReason: getPendingServerActionBlockReason }));
      const pendingNodes = render(projected);
      const pending = pendingNodes.filter(node => node.props.onClick && node.props.children === "แก้");
      expect(pending, `${operation}, submission attempted ${attempted}`).toHaveLength(1);
      expect(pending[0].props.disabled, `${operation}, submission attempted ${attempted}`).toBe(true);
      expect(pendingNodes.find(node => node.props.onClick && node.props.className?.includes("bg-danger"))?.props.disabled).toBe(operation !== "create" || attempted);
      const synced = render(confirmed);
      expect(synced.find(node => node.props.children === "แก้")?.props.disabled).toBe(false);
      expect(synced.find(node => node.props.onClick && node.props.className?.includes("bg-danger"))?.props.disabled).toBe(false);
    }
  }
});

test("a numbered pending row displays its base once without a second local reference", async () => {
  const event = await fixture();
  event.payload.localBillNo = "2610310001-D01";
  event.payload.billNumbering = { version: 1, issuerId: server, date: "2026-10-31", sequence: 1 };
  const { RubberBillsTable } = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillsTable")>(
    "src/components/rubber-bills/RubberBillsTable.tsx", purchaseContextDependencies({}));
  const noop = () => {};
  const tree = RubberBillsTable({ bills: [rubberBillFromSyncEvent(event, owner)!], page: 1, pageSize: 50,
    onPageChange: noop, onView: noop, onEdit: noop, onDelete: noop, onPrint: noop,
    onRetry: noop, onDiscardLocal: noop, onOpenOcrSourceImage: noop, retryDisabled: false, discardDisabled: false,
    getActionBlockReason: getPendingServerActionBlockReason });
  function textNodes(value: unknown): string[] {
    if (typeof value === "string") return [value];
    if (Array.isArray(value)) return value.flatMap(textNodes);
    return value && typeof value === "object" && "props" in value
      ? textNodes((value as { props: { children?: unknown } }).props.children) : [];
  }
  expect(textNodes(tree).filter(value => value === event.payload.localBillNo)).toHaveLength(1);
});

test("save and delete publish the local queue before releasing the mutation lock without waiting for network refresh", async () => {
  const event = await fixture();
  const client = new QueryClient();
  type Mutation = { onSuccess: (data: { approvalPending: boolean }, variables: { bill: RubberBill }) => unknown };
  const mutations: Mutation[] = [];
  let release!: () => void;
  let gate: Promise<void>;
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberBills")>("src/hooks/useRubberBills.ts", purchaseContextDependencies({
    "@tanstack/react-query": { useQueryClient: () => client, useMutation: (options: Mutation) => {
      mutations.push(options); return {};
    } },
    "@/lib/idb-queue": { ...queue, getPendingEvents: async () => { await gate; return [event]; } },
    "@/lib/money-flow/invalidation": { invalidateMoneyFlowLocation: () => new Promise(() => {}) },
  }), { navigator: { onLine: false } });
  hook.useRubberBillMutations(branch, owner, null);
  for (const mutation of mutations) {
    client.setQueryData(["rubberBillLocalState", owner, branch], { events: [] });
    gate = new Promise<void>(resolve => { release = resolve; });
    let released = false;
    const completion = Promise.resolve(mutation.onSuccess({ approvalPending: false }, {
      bill: rubberBillFromSyncEvent(event, owner)!,
    })).then(() => { released = true; });
    await Promise.resolve();
    expect(released).toBe(false);
    release();
    await completion;
    expect(client.getQueryData(["rubberBillLocalState", owner, branch])).toEqual({ events: [event] });
  }
  client.clear();
});

test("a post-commit queue read failure preserves success and keeps the committed bill locked", async () => {
  const event = await fixture();
  const client = new QueryClient();
  type Mutation = { onSuccess: (data: { approvalPending: boolean; committedLocalEvent: queue.SyncEvent }, variables: { bill: RubberBill }) => unknown };
  const mutations: Mutation[] = [];
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberBills")>("src/hooks/useRubberBills.ts", purchaseContextDependencies({
    "@tanstack/react-query": { useQueryClient: () => client, useMutation: (options: Mutation) => { mutations.push(options); return {}; } },
    "@/lib/idb-queue": { ...queue, getPendingEvents: async () => { throw new Error("storage unavailable after commit"); } },
    "@/lib/money-flow/invalidation": { invalidateMoneyFlowLocation: async () => {} },
  }), { navigator: { onLine: false } });
  hook.useRubberBillMutations(branch, owner, null);
  for (const mutation of mutations) {
    client.setQueryData(["rubberBillLocalState", owner, branch], { events: [] });
    await expect(Promise.resolve(mutation.onSuccess({ approvalPending: false, committedLocalEvent: event }, {
      bill: rubberBillFromSyncEvent(event, owner)!,
    }))).resolves.toBeUndefined();
    expect(client.getQueryData(["rubberBillLocalState", owner, branch])).toEqual({ events: [event] });
    const progressed = { ...event, status: "failed" as const, failureHttpStatus: 400, errorMessage: "กรุณาแก้ไขข้อมูล" };
    client.setQueryData(["rubberBillLocalState", owner, branch], { events: [progressed] });
    await mutation.onSuccess({ approvalPending: false, committedLocalEvent: event }, {
      bill: rubberBillFromSyncEvent(event, owner)!,
    });
    expect(client.getQueryData(["rubberBillLocalState", owner, branch])).toEqual({ events: [progressed] });
  }
  client.clear();
});

test("failed local publication preserves concurrent progress but replaces a stale proposal", async () => {
  const event = await fixture();
  const unrelated = await fixture();
  const client = new QueryClient();
  const key = ["rubberBillLocalState", owner, branch];
  let rejectRead!: (reason: Error) => void;
  const cache = loadSourceModule<typeof import("../src/lib/rubber-bills/feed-cache")>("src/lib/rubber-bills/feed-cache.ts", purchaseContextDependencies({
    "@/lib/idb-queue": { ...queue, getPendingEvents: () => new Promise((_resolve, reject) => { rejectRead = reject; }) },
  }));
  client.setQueryData(key, { events: [event, unrelated] });
  const publishing = cache.publishRubberBillLocalQueue(client, { ownerUserId: owner, locationId: branch }, event.id, event);
  const progressed = { ...event, status: "failed" as const, failureHttpStatus: 400 };
  client.setQueryData(key, { events: [progressed, unrelated] });
  rejectRead(new Error("read failed"));
  await publishing;
  expect(client.getQueryData(key)).toEqual({ events: [progressed, unrelated] });

  const stale = { ...event, payload: { ...event.payload, customerName: "old proposal" } };
  client.setQueryData(key, { events: [stale, unrelated] });
  const replacement = cache.publishRubberBillLocalQueue(client, { ownerUserId: owner, locationId: branch }, event.id, event);
  rejectRead(new Error("read failed"));
  await replacement;
  expect(client.getQueryData(key)).toEqual({ events: [unrelated, event] });

  client.setQueryData(key, { events: [] });
  const concurrentOtherBill = cache.publishRubberBillLocalQueue(client, { ownerUserId: owner, locationId: branch }, event.id, event);
  client.setQueryData(key, { events: [unrelated] });
  rejectRead(new Error("read failed"));
  await concurrentOtherBill;
  expect(client.getQueryData(key)).toEqual({ events: [unrelated, event] });
  client.clear();
});
function row(event: queue.SyncEvent, done = false): RubberQueueRow {
  return { commandId: event.payload.commandId, actorUserId: owner, locationId: event.locationId,
    clientTempId: event.id, action: event.operation, state: done ? "done" : "queued", acceptedAt: "2026-10-28T00:00:00Z",
    version: 1, attempts: 0, nextAttemptAt: "2026-10-28T00:00:00Z", errorCode: null,
    completedAt: done ? "2026-10-28T00:00:01Z" : null, canRetire: false,
    result: done ? { status: "synced", commandId: event.payload.commandId, id: server,
      serverBillNo: "S-CENTRAL", revisionNo: 1, serverReceivedAt: "2026-10-28T00:00:01Z" } : null };
}

type QueuePage = { rows: RubberQueueRow[]; counts: { pending: number; attention: number }; notices?: RubberQueueRow[] };
function queueStatusHarness(data: QueuePage, fetch: (url: string, init?: RequestInit) => Promise<Response>) {
  type Page = QueuePage;
  let readPage!: (options: { signal: AbortSignal }) => Promise<Page>;
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const openedDrafts: RubberBill[] = [];
  const client = new QueryClient();
  const ModalStub = ({ children }: { children: ReactNode; onClose: () => void }) => children;
  let cleanup: void | (() => void);
  let nextState = 0, nextRef = 0, mounted = false;
  const { RubberCentralQueueStatus } = loadSourceModule<typeof import("../src/components/rubber-bills/RubberCentralQueueStatus")>(
    "src/components/rubber-bills/RubberCentralQueueStatus.tsx", purchaseContextDependencies({
      "@/lib/run-blocking-edit": { runBlockingEdit: (action: (signal: AbortSignal) => Promise<unknown>) => action(new AbortController().signal) },
      "@/lib/auth-fetch": { authFetch: fetch },
      react: {
        useState: (initial: unknown) => {
          const index = nextState++;
          if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
          return [state[index], (value: unknown) => { state[index] = typeof value === "function" ? value(state[index]) : value; }];
        },
        useRef: (current: unknown) => {
          const index = nextRef++;
          return refs[index] ?? (refs[index] = { current });
        },
        useDeferredValue: (value: unknown) => value,
        useCallback: (callback: unknown) => callback,
        useEffect: () => {},
        useLayoutEffect: (effect: () => void | (() => void)) => { if (!mounted) cleanup = effect(); },
      },
      "@tanstack/react-query": {
        useQueryClient: () => client,
        useQuery: ({ queryKey, queryFn }: { queryKey: unknown[]; queryFn: typeof readPage }) => {
          if (queryKey[4] === "local") return { data: [] };
          readPage = queryFn;
          return { data };
        },
      },
      "@/hooks/useOnlineStatus": { useOnlineStatus: () => true },
      "@/components/shared/AlertDialog": { AlertDialog: () => null },
      "@/components/shared/ModalShell": { ModalShell: ModalStub },
    }));
  const render = () => {
    nextState = 0;
    nextRef = 0;
    const view = RubberCentralQueueStatus({ ownerUserId: owner, locationId: branch, locationName: "สาขา",
      onCorrect: (bill) => { openedDrafts.push(bill); } });
    mounted = true;
    return view;
  };
  type Control = { children?: unknown; onClick?: () => void; onClose?: () => void;
    onChange?: (event: { target: { value: string } }) => void };
  function findControl(node: unknown, type: string | typeof ModalStub, label?: string): Control | undefined {
    if (Array.isArray(node)) return node.map(child => findControl(child, type, label)).find(Boolean);
    if (!isValidElement<Control>(node)) return;
    if (node.type === type && (label === undefined || [node.props.children].flat().includes(label))) return node.props;
    return findControl(node.props.children, type, label);
  }
  return { render, findControl, readPage: () => readPage({ signal: new AbortController().signal }),
    setData: (page: Page) => { data = page; }, openedDrafts,
    close: () => findControl(render(), ModalStub)!.onClose!(), unmount: () => cleanup?.() };
}

test("completed conflicts appear only when the operator opens queue results", async () => {
  const event = await fixture();
  const clientTempId = `request:${server}`;
  const reference = "L-OLD-CONFLICT";
  const notice: RubberQueueRow = { ...row(event, true), action: "cancel", clientTempId,
    reference, errorCode: "REQUEST_CHANGED",
    result: { status: "discarded", commandId: event.payload.commandId, operation: "cancel", clientTempId } };
  const counts = { pending: 0, attention: 0 };
  const h = queueStatusHarness({ rows: [], counts, notices: [notice] }, async (url) => {
    const params = new URL(url, "http://localhost").searchParams;
    expect(params.get("includeNotices")).toBe("false");
    const rows = params.get("history") === "true" && reference.includes(params.get("search") ?? "") ? [notice] : [];
    return Response.json({ rows, counts, notices: [notice] });
  });
  const { render, findControl } = h;
  const initial = render();
  expect(renderToStaticMarkup(initial)).not.toContain(reference);
  findControl(initial, "button", "คิวซิงก์ ")!.onClick!();
  const opened = render();
  expect(renderToStaticMarkup(opened)).not.toContain(reference);
  findControl(opened, "button", "ผลดำเนินการ")!.onClick!();
  const search = findControl(render(), "input")!.onChange!;
  for (const term of ["missing", "OLD-CONFLICT"]) {
    search({ target: { value: term } });
    render();
    const data = await h.readPage();
    h.setData(data);
    expect(data).not.toHaveProperty("notices");
    expect(renderToStaticMarkup(render()).includes(reference)).toBe(term === "OLD-CONFLICT");
  }
  h.close();
  render();
  h.setData(await h.readPage());
  findControl(render(), "button", "คิวซิงก์ ")!.onClick!();
  expect(renderToStaticMarkup(render())).not.toContain(reference);
});

for (const action of ["stay", "close", "leave"] as const) test(`a late queue draft opens only while its queue is active (${action})`, async () => {
  const event = await fixture();
  const draftRow = { ...row(event), state: "correction_required" as const };
  let resolveDraft!: (response: Response) => void;
  let signal: AbortSignal | null | undefined;
  const h = queueStatusHarness({ rows: [draftRow], counts: { pending: 1, attention: 1 } }, async (_url, init) => {
    signal = init?.signal;
    return new Promise(resolve => { resolveDraft = resolve; });
  });
  h.findControl(h.render(), "button", "คิวซิงก์ ")!.onClick!();
  h.findControl(h.render(), "button", "แก้ไขร่าง")!.onClick!();
  if (action === "close") h.close();
  if (action === "leave") h.unmount();
  resolveDraft(Response.json({
    commandId: draftRow.commandId, clientTempId: draftRow.clientTempId,
    actorUserId: owner, locationId: branch, payload: event.payload,
  }));
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(h.openedDrafts).toHaveLength(action === "stay" ? 1 : 0);
  if (action !== "stay") expect(signal?.aborted).toBe(true);
});

function runner(fetch: (url: string, init?: RequestInit) => Promise<Response>, session = async () => true,
  acknowledge = completion.acknowledgeRubberCommand,
  invalidate: (...args: Parameters<typeof invalidateMoneyFlowLocation>) => Promise<unknown> = async () => {},
  remember: (...args: unknown[]) => void = () => {}) {
  return loadSourceModule<typeof import("../src/lib/rubber-bills/central-sync")>("src/lib/rubber-bills/central-sync.ts", purchaseContextDependencies({
    "@/lib/idb-core": idb, "@/lib/idb-queue": queue,
    "./fsc-settings": { parseFscSettings, rememberFscSettings: remember },
    "@/lib/auth-fetch": { authFetch: fetch, canSyncCurrentSession: session },
    "./complete-command": { ...completion, acknowledgeRubberCommand: acknowledge },
    "@/lib/rubber-bills/complete-command": completion,
    "@/lib/money-flow/invalidation": { invalidateMoneyFlowLocation: invalidate },
    "@/lib/rubber-bills/background-notifications": { notifyRubberBackgroundFailure: async () => {}, notifyRubberManagerOutcome: () => {} },
  }), { navigator: { onLine: true } });
}
const client = { invalidateQueries: async () => {} } as never;

test("Realtime receipt recovery checks only its selected branch and product", async () => {
  const visible = await fixture(), elsewhere = await fixture(otherBranch), otherProduct = await fixture();
  for (const event of [visible, elsewhere, otherProduct]) await queue.updateSyncEvent({ ...event, centralAccepted: true,
    payload: { ...event.payload, ...(event === otherProduct ? { productType: "cassava" } : {}) },
    nextAttemptAt: Date.now() + 900_000 } as queue.SyncEvent);
  const reads: string[] = [];
  const sync = runner(async url => { reads.push(url); return Response.json(row(visible, true)); });
  await sync.runRubberCentralQueue(client, owner, true, { locationId: branch, productType: "rubber" });
  expect(reads).toHaveLength(1);
  expect((await sync.rubberOwnerWork(owner)).map(event => event.id)).toEqual([elsewhere.id, otherProduct.id]);
});

for (const locations of [[branch, otherBranch], undefined, ["invalid-branch"]]) {
  test(`confirmed purchase correction refreshes affected branches only: ${JSON.stringify(locations)}`, async () => {
    const sync = runner(async () => {
      const [event] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
      const terminal = row(event, true);
      return Response.json({ ...terminal, action: "approve", result: {
        status: "approved", commandId: event.payload.commandId, operation: "update", requestId: event.payload.targetRequestId,
        billId: server, syncResult: { ...terminal.result, revisionNo: 2 },
        ...(locations === undefined ? {} : { affectedLocationIds: locations }),
      } });
    }, undefined, undefined, invalidateMoneyFlowLocation);
    await sync.acceptRubberManagerCommand(owner, branch, crypto.randomUUID(), "approve");
    const cache = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    const source = moneyFlowQueryKeys.rubberBillOperationalFeed(owner, branch, "all", "any", "");
    const destination = moneyFlowQueryKeys.rubberBillOperationalFeed(owner, otherBranch, "all", "any", "");
    const unrelated = moneyFlowQueryKeys.rubberBillOperationalFeed(owner, server, "all", "any", "");
    for (const key of [source, destination, unrelated, moneyFlowQueryKeys.stock(otherBranch)]) cache.setQueryData(key, { cost: 4000 });
    await sync.runRubberCentralQueue(cache, owner);
    const valid = locations?.[0] !== "invalid-branch";
    expect(await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch })).toHaveLength(valid ? 0 : 1);
    expect(cache.getQueryState(source)?.isInvalidated).toBe(valid);
    expect(cache.getQueryState(destination)?.isInvalidated).toBe(Boolean(valid && locations));
    expect(cache.getQueryState(moneyFlowQueryKeys.stock(otherBranch))?.isInvalidated).toBe(Boolean(valid && locations));
    expect(cache.getQueryState(unrelated)?.isInvalidated).toBe(false);
    cache.clear();
  });
}

test("accepted cassava receipt polls retain their product header", async () => {
  const base = await fixture();
  const event = { ...base, centralAccepted: true, payload: { ...base.payload, productType: "cassava" } };
  await queue.updateSyncEvent(event);
  let headers: Headers | undefined;
  const sync = runner(async (_url, init) => {
    headers = new Headers(init?.headers);
    return Response.json({ ...row(event, true), productType: "cassava" });
  });
  await sync.runRubberCentralQueue(client, owner);
  expect(headers?.get("X-Lanflow-Product")).toBe("cassava");
  expect(await queue.getPendingEvents(event)).toHaveLength(0);
});

test("a branch refresh cannot hold up the next approval command", async () => {
  const submitted: string[] = [];
  const sync = runner(async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    const event = (await sync.rubberOwnerWork(owner)).find(event => event.payload.commandId === payload.commandId)!;
    submitted.push(event.locationId);
    const terminal = row(event, true);
    return Response.json({ ...terminal, action: "approve", result: {
      status: "approved", commandId: terminal.commandId, requestId: payload.targetRequestId,
      operation: "update", billId: server, syncResult: terminal.result,
    } });
  }, undefined, undefined, invalidateMoneyFlowLocation);
  const cache = new QueryClient();
  const key = moneyFlowQueryKeys.rubberBillOperationalFeed(owner, branch, "latest", "any", "");
  let finish!: () => void;
  let refreshStarted!: () => void;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  const started = new Promise<void>(resolve => { refreshStarted = resolve; });
  cache.setQueryData(key, { branches: [branch] });
  const observer = new QueryObserver(cache, { queryKey: key, refetchOnMount: false, queryFn: async () => {
    refreshStarted();
    await slow;
    return { branches: [branch] };
  } });
  const unsubscribe = observer.subscribe(() => {});
  const runs: Promise<void>[] = [];
  try {
    await sync.acceptRubberManagerCommand(owner, branch, server, "approve");
    runs.push(sync.runRubberCentralQueue(cache, owner));
    await started;
    expect(await sync.rubberOwnerWork(owner)).toHaveLength(0);
    await sync.acceptRubberManagerCommand(owner, otherBranch, branch, "approve");
    runs.push(sync.runRubberCentralQueue(cache, owner));
    await expect.poll(() => submitted.slice(), { timeout: 1000 }).toEqual([branch, otherBranch]);
    await Promise.all(runs);
    expect(await sync.rubberOwnerWork(owner)).toHaveLength(0);
    expect(observer.getCurrentResult().isFetching).toBe(true);
  } finally {
    finish();
    await Promise.allSettled(runs);
    unsubscribe();
    cache.clear();
  }
});

test("the opposite product receipt cannot acknowledge a matching command", async () => {
  for (const product of ["rubber", "cassava"] as const) {
    const base = await fixture();
    const event = { ...base, payload: { ...base.payload, ...(product === "cassava" ? { productType: product } : {}) } };
    await queue.updateSyncEvent(event);
    const sync = runner(async () => Response.json({ ...row(event, true),
      ...(product === "rubber" ? { productType: "cassava" } : {}) }));
    await sync.runRubberCentralQueue(client, owner);
    expect((await queue.getPendingEvents(event)).some(current => current.queueId === event.queueId)).toBe(true);
    await queue.removeSyncEvent(event.queueId!);
  }
});

test("a canonical terminal receipt completes an uppercase command saved in the local queue", async () => {
  const event = await fixture();
  const commandId = "ad000000-0000-4000-8000-000000000099";
  const uppercase = commandId.toUpperCase();
  await queue.updateSyncEvent({ ...event, payload: { ...event.payload, commandId: uppercase, idempotencyKey: uppercase } });
  const receipt = row({ ...event, payload: { ...event.payload, commandId } }, true);
  const sync = runner(async () => Response.json(receipt));
  await sync.runRubberCentralQueue(client, owner);
  expect(await sync.rubberOwnerWork(owner)).toHaveLength(0);
});

test("a stale admission failure cannot erase another window's confirmed admission", async () => {
  const event = await fixture();
  await queue.updateSyncEvent({ ...event, serverSubmissionAttempted: true });
  const sync = runner(async () => {
    const [current] = await queue.getPendingEvents(event);
    await queue.updateSyncEvent({ ...current, centralAccepted: true } as queue.SyncEvent);
    return Response.json({}, { status: 503 });
  });
  await sync.runRubberCentralQueue(client, owner);
  expect((await sync.rubberOwnerWork(owner))[0]).toMatchObject({
    centralAccepted: true, serverSubmissionAttempted: true, payload: event.payload,
  });
});

for (const failure of ["throw", "false"] as const) test(`a confirmed receipt survives a failed local acknowledgement (${failure})`, async () => {
  const event = await fixture();
  const methods: string[] = [];
  let attempts = 0;
  const sync = runner(async (_url, init) => {
    methods.push(init?.method ?? "GET");
    return Response.json(row(event, true));
  }, async () => true, async (current, result) => {
    if (++attempts !== 1) return completion.acknowledgeRubberCommand(current, result);
    if (failure === "throw") throw new Error("local acknowledgement failed");
    return false;
  });
  const started = Date.now();
  await sync.runRubberCentralQueue(client, owner);
  const retained = (await sync.rubberOwnerWork(owner))[0];
  expect(retained).toMatchObject({ centralAccepted: true, status: "pending", payload: event.payload });
  expect(retained.nextAttemptAt).toBeGreaterThanOrEqual(started + 15_000);
  await sync.runRubberCentralQueue(client, owner);
  expect(methods).toEqual(["POST"]);
  await sync.runRubberCentralQueue(client, owner, true);
  expect(methods).toEqual(["POST", "GET"]);
  expect(await sync.rubberOwnerWork(owner)).toHaveLength(0);
});

for (const failure of ["throw", "false"] as const) test(`local acknowledgement recovery preserves a concurrent replacement (${failure})`, async () => {
  const event = await fixture();
  const replacementId = crypto.randomUUID();
  const sync = runner(async () => Response.json(row(event, true)), async () => true, async (current) => {
    await queue.updateSyncEvent({ ...current, centralAccepted: false, serverSubmissionAttempted: false,
      payload: { ...current.payload, commandId: replacementId, idempotencyKey: replacementId } } as queue.SyncEvent);
    if (failure === "throw") throw new Error("acknowledgement lost its snapshot");
    return false;
  });
  await sync.runRubberCentralQueue(client, owner);
  const [retained] = await sync.rubberOwnerWork(owner);
  expect(retained.payload.commandId).toBe(replacementId);
  expect(retained.centralAccepted).toBe(false);
  expect(retained.serverSubmissionAttempted).toBe(false);
});

for (const bound of [true, false]) test(`manager admission rejection removes only its matching local command (${bound})`, async () => {
  const run = runner(async (_url, init) => {
    const sent = JSON.parse(String(init?.body));
    return Response.json({
      errorCode: "REQUEST_CHANGED", commandId: bound ? sent.commandId : crypto.randomUUID(),
      clientTempId: sent.clientTempId, queueAction: sent.queueAction, targetRequestId: sent.targetRequestId,
    }, { status: 409 });
  });
  await run.acceptRubberManagerCommand(owner, branch, server, "approve");
  await run.runRubberCentralQueue(client, owner);
  expect(await run.rubberOwnerWork(owner)).toHaveLength(bound ? 0 : 1);
});

for (const action of ["approve", "cancel"] as const) test(`permission rejection releases only matching unaccepted ${action}`, async () => {
  for (const mode of ["unbound", "accepted", "denied"]) {
    const target = crypto.randomUUID();
    const run: ReturnType<typeof runner> = runner(async () => Response.json({
      errorCode: "APPROVAL_FORBIDDEN", commandId: event.payload.commandId, clientTempId: event.id,
      queueAction: action, targetRequestId: mode === "unbound" ? otherBranch : target,
    }, { status: 403 }));
    await run.acceptRubberManagerCommand(owner, branch, target, action);
    const [event] = await run.rubberOwnerWork(owner);
    if (mode === "accepted") await queue.updateSyncEvent({ ...event, centralAccepted: true });
    await run.runRubberCentralQueue(client, owner);
    expect(await run.rubberOwnerWork(owner)).toHaveLength(mode === "denied" ? 0 : 1);
    if (mode !== "denied") await queue.removeSyncEvent(event.queueId!);
  }
});

for (const bound of [true, false]) test(`price-limit rejection ends only a bound unaccepted approval command (${bound})`, async () => {
  const run = runner(async (_url, init) => {
    const sent = JSON.parse(String(init?.body));
    return Response.json({ errorCode: "APPROVAL_PRICE_LIMIT_EXCEEDED", commandId: bound ? sent.commandId : crypto.randomUUID(),
      clientTempId: sent.clientTempId, queueAction: sent.queueAction, targetRequestId: sent.targetRequestId }, { status: 403 });
  });
  await run.acceptRubberManagerCommand(owner, branch, server, "approve");
  await run.runRubberCentralQueue(client, owner);
  expect(await run.rubberOwnerWork(owner)).toHaveLength(bound ? 0 : 1);
});

for (const action of ["approve", "cancel"] as const) test(`confirmed ${action} clears the modal even when an older branch read finishes late`, async () => {
  const sync = runner(async () => {
    const [event] = await sync.rubberOwnerWork(owner);
    const terminal = row(event, true);
    const result = action === "cancel"
      ? { status: "cancelled", commandId: terminal.commandId, requestId: server }
      : { status: "approved", commandId: terminal.commandId, requestId: server, operation: "update",
        billId: otherBranch, syncResult: { ...terminal.result, id: otherBranch } };
    return Response.json({ ...terminal, action, productType: "cassava", result });
  }, undefined, undefined, invalidateMoneyFlowLocation);
  const cache = new QueryClient();
  const prefix = [...moneyFlowQueryKeys.rubberBillOperationalFeedRoot(), "approvalQueue", owner, branch];
  const key = [...prefix, "cassava"];
  const other = { approvalRequestId: crypto.randomUUID() };
  const before = [{ approvalRequestId: server }, other];
  cache.setQueryData(key, before);
  cache.setQueryData([...prefix, "rubber"], before);
  let finish!: () => void;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  let branchSignal!: AbortSignal;
  const read = cache.fetchQuery({ queryKey: key, queryFn: async ({ signal }) => {
    branchSignal = signal;
    await slow;
    return before;
  } });
  try {
    await sync.acceptRubberManagerCommand(owner, branch, server, action, "cassava");
    await sync.runRubberCentralQueue(cache, owner);
    expect(await sync.rubberOwnerWork(owner)).toHaveLength(0);
    expect(cache.getQueryState(key)?.isInvalidated).toBe(true);
    finish();
    await read;
    expect(branchSignal.aborted).toBe(true);
    expect(cache.getQueryData(key)).toEqual([other]);
    expect(cache.getQueryData([...prefix, "rubber"])).toEqual(before);
  } finally {
    finish();
    cache.clear();
  }
});

test("confirmed cancellation removes only the matching cached request", async () => {
  const sync = runner(async () => {
    const [event] = await sync.rubberOwnerWork(owner);
    return Response.json({ ...row(event, true), action: "cancel",
      result: { status: "cancelled", commandId: event.payload.commandId, requestId: server } });
  });
  const cache = new QueryClient();
  const key = [...moneyFlowQueryKeys.rubberBillOperationalFeedRoot(), owner, branch, "pending_approval"];
  const other = { approvalRequestId: crypto.randomUUID() };
  cache.setQueryData(key, { pages: [{ bills: [{ approvalRequestId: server.toUpperCase() }, other] }] });
  const modalKey = moneyFlowQueryKeys.rubberApprovalQueue(owner, branch, "rubber");
  cache.setQueryData(modalKey, [{ approvalRequestId: server }, other]);
  await expect(cache.fetchQuery({ queryKey: modalKey, retry: false,
    queryFn: async () => { throw new Error("branch offline"); } })).rejects.toThrow("branch offline");
  await sync.acceptRubberManagerCommand(owner, branch, server, "cancel");
  await sync.runRubberCentralQueue(cache, owner);
  expect(cache.getQueryData(key)).toEqual({ pages: [{ bills: [other] }] });
  expect(cache.getQueryState(modalKey)?.status).toBe("error");
  cache.clear();
});

for (const errorCode of ["APPROVAL_PRICE_LIMIT_EXCEEDED", "APPROVAL_PRICE_NOT_READY", "APPROVAL_PRICE_MISSING", "PURCHASE_CORRECTION_WEIGHT", "BILL_CHANGED_OR_LOCKED", "REQUEST_CHANGED"]) test(`terminal ${errorCode} acknowledges the command without removing the pending request cache`, async () => {
  const source = await fixture(); await queue.removeSyncEvent(source.queueId!);
  const request = "ad000000-0000-4000-8000-000000000098";
  const commandId = crypto.randomUUID();
  const { queueId: _previousId, ...base } = source;
  const event: queue.SyncEvent = { ...base, id: `request:${request}`, operation: "update", centralAccepted: true,
    payload: { ...source.payload, commandId, idempotencyKey: commandId, clientTempId: `request:${request}`, queueAction: "approve", targetRequestId: request } };
  await queue.enqueueSyncEvent(event);
  const receipt = { ...row(event, true), action: "approve", errorCode,
    result: { status: "discarded", commandId, operation: "approve", clientTempId: event.id, errorCode } };
  const cacheClient = new QueryClient();
  const key = [...moneyFlowQueryKeys.rubberBillOperationalFeedRoot(), owner, branch, "pending_approval"];
  const modalKey = moneyFlowQueryKeys.rubberApprovalQueue(owner, branch, "rubber");
  const cached = { pages: [{ bills: [{ approvalRequestId: request }], nextCursor: null }], pageParams: [null] };
  cacheClient.setQueryData(key, cached);
  cacheClient.setQueryData(modalKey, cached.pages[0].bills);
  const sync = runner(async () => Response.json(receipt), undefined, undefined, invalidateMoneyFlowLocation);
  await sync.runRubberCentralQueue(cacheClient, owner, true);
  expect(await sync.rubberOwnerWork(owner)).toHaveLength(0);
  expect(cacheClient.getQueryData(key)).toEqual(cached);
  expect(cacheClient.getQueryData(modalKey)).toEqual(cached.pages[0].bills);
  expect(cacheClient.getQueryState(key)?.isInvalidated).toBe(true);
  cacheClient.clear();
});

for (const nullMetadata of [false, true]) test(`a bound numbering rejection stays visible and does not retry automatically (null=${nullMetadata})`, async () => {
  const event = await fixture();
  event.payload.billNumbering = nullMetadata ? null : { version: 1, issuerId: server, date: "2026-10-28", sequence: 1 };
  await queue.updateSyncEvent(event);
  let calls = 0;
  const run = runner(async () => { calls++; return Response.json({ errorCode: "NUMBERING_REJECTED",
    commandId: event.payload.commandId, clientTempId: event.id, operation: event.operation,
    errorMessage: "เลขบิลไม่ตรงกับทะเบียน กรุณาตรวจสอบกับผู้ดูแล" }, { status: 400 }); });
  await run.runRubberCentralQueue(client, owner);
  const [saved] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
  expect(saved.status).toBe("failed");
  expect(saved.serverSubmissionAttempted).toBe(true);
  expect(saved.payload).toEqual(event.payload);
  expect(saved.errorMessage).toContain("เลขบิลไม่ตรง");
  await run.runRubberCentralQueue(client, owner, true);
  expect(calls).toBe(1);
});

test("only an identity-bound payment rejection releases the draft for correction", async () => {
  const event = await fixture();
  let calls = 0;
  const run = runner(async () => {
    calls++;
    return Response.json({ status: "failed", errorCode: "PURCHASE_PAYMENT_REJECTED",
      commandId: calls === 1 ? crypto.randomUUID() : event.payload.commandId,
      clientTempId: event.id, operation: event.operation, errorMessage: "ยอดจ่ายกีบไม่ตรงกับยอดบิล" }, { status: 400 });
  });
  await run.runRubberCentralQueue(client, owner);
  const [deferred] = await queue.getPendingEvents(event);
  expect(deferred.status).toBe("pending");
  await queue.updateSyncEvent({ ...deferred, nextAttemptAt: 0 } as typeof deferred);
  await run.runRubberCentralQueue(client, owner);
  const [saved] = await queue.getPendingEvents(event);
  expect(saved.status).toBe("failed");
  expect(saved.failureHttpStatus).toBe(400);
  expect(saved.failureCode).toBe("PURCHASE_PAYMENT_REJECTED");
  expect(saved.serverSubmissionAttempted).toBe(false);
  const local = (await import("../src/lib/rubber-bills/local-feed")).rubberBillFromSyncEvent(saved, owner);
  expect(local?.canCorrectSyncFailure).toBe(true);
  await run.runRubberCentralQueue(client, owner, true);
  expect(calls).toBe(2);
});

for (const status of [400, 403, 409]) test(`a bound FSC rejection remains editable and can save a corrected command (${status})`, async () => {
  const event = await fixture(); let calls = 0; const settings = { enabled: false, revision: 2, mode: "choice", rate: 2 }; const remembered: unknown[][] = [];
  event.payload.purchaseFsc = { kind: "fsc", documents: [1, 2], sixCuts: true, basePrice: 20, rate: 1.5, price: 21.5, settingsRevision: 1, notice: DEFAULT_FSC_NOTICE };
  event.payload.items = [{ itemType: "weigh", title: "1", sequenceNo: 1, inWeight: 1000, outWeight: 0, netWeight: 1000, unitPrice: 21.5, totalAmount: 21500 }];
  await queue.updateSyncEvent(event);
  const run = runner(async url => { if (url === "/api/lanflow") return Response.json({ locations: [{ id: branch, fscSettings: settings }] }); calls++; return Response.json({ errorCode: "FSC_REJECTED",
    commandId: event.payload.commandId, clientTempId: event.id, operation: event.operation,
    errorMessage: "ค่าตั้ง FSC เปลี่ยนแล้ว กรุณาแก้ไขบิล" }, { status }); }, undefined, undefined, undefined, (...args) => remembered.push(args));
  await run.runRubberCentralQueue(client, owner);
  const [saved] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
  expect(saved.status).toBe("failed"); expect(saved.failureCode).toBe("FSC_REJECTED");
  expect(saved.serverSubmissionAttempted).toBe(false); expect(saved.payload).toEqual(event.payload);
  const local = (await import("../src/lib/rubber-bills/local-feed")).rubberBillFromSyncEvent(saved, owner);
  expect(local?.canCorrectSyncFailure).toBe(true);
  expect(remembered).toEqual(status === 409 ? [[owner, branch, settings]] : []);
  await run.runRubberCentralQueue(client, owner, true); expect(calls).toBe(1);
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberBills")>("src/hooks/useRubberBills.ts", {
    "@tanstack/react-query": { useQueryClient: () => ({}), useMutation: (o: { mutationFn: unknown }) => ({ mutateAsync: o.mutationFn }) },
    "@/lib/idb-queue": queue,
    "@/lib/auth-fetch": { authFetch: async () => Response.json({ generation: 7, queueVersion: 9, revisionNo: 0 }), assertApiResponse: async () => {} },
  }, { navigator: { onLine: true } });
  const result = await hook.useRubberBillMutations(branch, owner, { locationId: branch, centralPrice: 20,
    priceAllowance: 0, effectivePriceCap: 20, editWindowMinutes: 60, priceRuleRevision: 1,
    nonCurrentDateRequiresApproval: true, groupId: null, ruleSource: "ungrouped" })
    .updateBill({ ...local!, customerName: "Corrected", weighItems: local!.weighItems!.map(item => ({ ...item, price: 22 })),
      purchaseFsc: { ...local!.purchaseFsc!, rate: 2, price: 22, settingsRevision: 2 } }, undefined, saved);
  const [corrected] = await queue.getPendingEvents(saved);
  expect(corrected.status).toBe("pending"); expect(corrected.failureCode).toBeUndefined();
  expect(corrected.serverSubmissionAttempted).toBe(false); expect(corrected.centralAccepted).toBe(false);
  expect(corrected.payload.customerName).toBe("Corrected"); expect(corrected.payload.expectedRevisionNo).toBe(0);
  expect(corrected.payload.commandId).not.toBe(saved.payload.commandId);
  expect(corrected.payload.idempotencyKey).toBe(corrected.payload.commandId);
  expect(corrected.payload.expectedCommandGeneration).toBe(7); expect(corrected.payload.expectedQueueVersion).toBe(9);
  expect(corrected.payload.purchaseFsc).toMatchObject({ rate: 2, price: 22, settingsRevision: 2 });
  expect(corrected.payload.netTotal).toBe(22000);
  expect("committedLocalEvent" in result && result.committedLocalEvent?.payload.commandId).toBe(corrected.payload.commandId);
});

test("FSC correction keeps unbound conflicts, attempted commands and offline central drafts locked", async () => {
  for (const variant of ["unbound", "attempted", "offline", "conflict"] as const) {
    const event = await fixture();
    event.status = variant === "conflict" ? "conflict" : "failed";
    event.failureHttpStatus = 409;
    event.failureCode = variant === "unbound" ? undefined : "FSC_REJECTED";
    event.serverSubmissionAttempted = variant === "attempted";
    await queue.updateSyncEvent(event);
    const hook = loadSourceModule<typeof import("../src/hooks/useRubberBills")>("src/hooks/useRubberBills.ts", {
      "@tanstack/react-query": { useQueryClient: () => ({}), useMutation: (o: { mutationFn: unknown }) => ({ mutateAsync: o.mutationFn }) },
      "@/lib/idb-queue": queue,
    }, { navigator: { onLine: variant !== "offline" } });
    const saving = hook.useRubberBillMutations(branch, owner, { locationId: branch, centralPrice: 20,
      priceAllowance: 0, effectivePriceCap: 20, editWindowMinutes: 60, priceRuleRevision: 1,
      nonCurrentDateRequiresApproval: false, groupId: null, ruleSource: "ungrouped" })
      .updateBill({ ...rubberBillFromSyncEvent(event, owner)!, customerName: "Forbidden correction" }, undefined, event);
    const error = await saving.then(() => "", (cause: Error) => cause.message);
    expect(error).toContain(variant === "attempted" ? "กำลังยืนยันผล"
      : variant === "offline" ? "ต้องออนไลน์เพื่อตรวจข้อมูลล่าสุด" : "ไม่สามารถบันทึกได้");
    const [unchanged] = await queue.getPendingEvents(event);
    expect(unchanged.payload).toEqual(event.payload);
    expect(unchanged.status).toBe(event.status);
    await queue.removeSyncEvent(event.queueId!);
  }
});
test("an FSC rejection for another command cannot terminate the current admission", async () => {
  const event = await fixture();
  const run = runner(async () => Response.json({ errorCode: "FSC_REJECTED", commandId: crypto.randomUUID(),
    clientTempId: event.id, operation: event.operation, errorMessage: "wrong command" }, { status: 409 }));
  await run.runRubberCentralQueue(client, owner);
  const [saved] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
  expect(saved.status).toBe("pending"); expect(saved.failureCode).toBeUndefined();
});
test("an unbound numbering error cannot declare another command failed", async () => {
  const event = await fixture();
  event.payload.billNumbering = { version: 1, issuerId: server, date: "2026-10-28", sequence: 1 };
  await queue.updateSyncEvent(event);
  const run = runner(async () => Response.json({ errorCode: "NUMBERING_REJECTED", commandId: crypto.randomUUID(),
    clientTempId: event.id, operation: event.operation, errorMessage: "wrong command" }, { status: 400 }));
  await run.runRubberCentralQueue(client, owner);
  const [saved] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
  expect(saved.status).toBe("pending");
  expect(saved.failureCode).toBeUndefined();
});

for (const scenario of ["disposed", "empty", "blocked"] as const) {
test(`active polling schedules only eligible work (${scenario})`, async () => {
  let cleanup!: () => void;
  let poll!: () => Promise<void>;
  let onActivity!: () => void;
  let release!: (events: queue.SyncEvent[]) => void;
  let calls = 0;
  const delays: number[] = [];
  const hook = loadSourceModule<typeof import("../src/hooks/useLanFlowOfflineSyncCoordinator")>("src/hooks/useLanFlowOfflineSyncCoordinator.ts", purchaseContextDependencies({
    "@/hooks/useBusinessCacheStatus": { useBusinessCacheStatus: () => undefined },
    react: { useEffect: (effect: () => () => void) => { cleanup = effect(); } },
    sonner: { toast: { error: () => {} } },
    "@tanstack/react-query": { useQueryClient: () => client },
    "@/lib/connectivity": { isDeviceOnline: () => true, subscribeConnectivity: () => () => {} },
    "@/lib/rubber-bills/background-notifications": { registerRubberBackgroundNotifications: () => () => {} },
    "@/hooks/useIncomeExpense": { syncPendingIncomeExpense: async () => {} },
    "@/hooks/useRubberBills": { syncPendingRubberBills: async () => {} },
    "@/lib/income-expense/background-sync": { runIncomeExpenseBackground: async () => {} },
    "@/lib/rubber-bills/central-sync": { runRubberCentralQueue: async () => { calls++; },
      planRubberQueueWork: runner(async () => Response.json({})).planRubberQueueWork,
      subscribeRubberQueueActivity: (_owner: string, callback: () => void) => {
        onActivity = callback;
        callback();
        return () => {};
      },
      rubberOwnerWork: () => new Promise(resolve => { release = resolve; }) },
  }), { window: { addEventListener: () => {}, removeEventListener: () => {} },
    setInterval: () => 1,
    clearInterval: () => {}, setTimeout: (callback: () => Promise<void>, delay: number) => {
      if (delay === 2_000 || delay === 30_000) { poll = callback; delays.push(delay); } return 1;
    }, clearTimeout: () => {} });
  hook.useLanFlowOfflineSyncCoordinator({ ownerUserId: owner, locationId: branch });
  const initialCalls = calls;
  const pending = poll();
  if (scenario === "disposed") cleanup();
  const events = scenario === "empty" ? [] : [await fixture()];
  if (scenario === "blocked") {
    events[0] = { ...events[0], serverSubmissionAttempted: true, nextAttemptAt: Date.now() + 60_000 } as queue.SyncEvent;
    events.push(await fixture());
  }
  release(events);
  await pending;
  expect(calls).toBe(initialCalls);
  expect(delays).toEqual(scenario === "blocked" ? [2_000, 30_000] : [2_000]);
  if (scenario === "blocked") {
    onActivity();
    expect(delays).toEqual([2_000, 30_000, 2_000]);
  }
  if (scenario !== "disposed") cleanup();
});
}

for (const central of [false, true]) {
  test(`local discard ${central ? "preserves a central correction" : "still removes a legacy failure"}`, async () => {
    const event = await fixture();
    event.payload.centralQueue = central;
    event.status = "failed"; event.failureHttpStatus = 400; event.serverSubmissionAttempted = false;
    await queue.updateSyncEvent(event);
    expect(rubberBillFromSyncEvent(event, owner)?.canDiscardSyncFailure).toBe(!central);
    let deletedReceipts = 0;
    const hook = loadSourceModule<typeof import("../src/hooks/useRubberBills")>("src/hooks/useRubberBills.ts", purchaseContextDependencies({
      "@tanstack/react-query": { useQueryClient: () => client, useMutation: (options: unknown) => options },
      "@/lib/idb-queue": { ...queue, deleteRubberBillReceiptSnapshotsByClientTempId: async () => { deletedReceipts++; } },
      "@/lib/money-flow/invalidation": { invalidateMoneyFlowLocation: async () => {} },
    }), { navigator: { onLine: true } });
    const discard = hook.useRubberBillMutations(branch, owner).discardSyncProblem(event.id);
    const error = await discard.then(() => null, (cause: Error) => cause.message);
    if (central) expect(error).toContain("คิวซิงก์กลาง");
    else expect(error).toBeNull();
    expect(await queue.getPendingEvents(event)).toHaveLength(central ? 1 : 0);
    expect(deletedReceipts).toBe(central ? 0 : 1);
  });
}

test("central correction displays a disabled discard action while legacy failure remains discardable", async () => {
  const event = await fixture(); event.status = "failed"; event.failureHttpStatus = 400;
  const { RubberBillsTable } = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillsTable")>(
    "src/components/rubber-bills/RubberBillsTable.tsx", purchaseContextDependencies({}));
  type Element = { props: { children?: unknown; "aria-label"?: string; disabled?: boolean } };
  function nodes(value: unknown): Element[] {
    if (Array.isArray(value)) return value.flatMap(nodes);
    if (!value || typeof value !== "object" || !("props" in value)) return [];
    const element = value as Element;
    return [element, ...nodes(element.props.children)];
  }
  for (const central of [false, true]) {
    event.payload.centralQueue = central;
    const tree = RubberBillsTable({ bills: [rubberBillFromSyncEvent(event, owner)!], page: 1, pageSize: 50,
      onPageChange: () => {}, onView: () => {}, onEdit: () => {}, onDelete: () => {},
      onPrint: () => {}, onRetry: () => {}, onDiscardLocal: () => {}, onOpenOcrSourceImage: () => {},
      retryDisabled: false, discardDisabled: false });
    const label = central ? "กรุณาแก้ไขร่างจากคิวซิงก์กลาง" : "ทิ้งรายการค้างในเครื่อง";
    const discard = nodes(tree).find(node => node.props["aria-label"] === label);
    expect(discard).toBeDefined();
    expect(discard!.props.disabled).toBe(central);
  }
});

test("central admission keeps immutable local work until a confirmed business result", async () => {
  const event = await fixture();
  const sends: { url: string; method?: string; payload?: unknown }[] = [];
  const sync = runner(async (url, init) => {
    sends.push({ url, method: init?.method, payload: init?.body && JSON.parse(String(init.body)) });
    return Response.json(row(event));
  });
  await sync.runRubberCentralQueue(client, owner);
  const [current] = await queue.getPendingEvents(event);
  expect(current.payload).toEqual(event.payload);
  expect(current.serverSubmissionAttempted).toBe(true);
  expect(sends).toHaveLength(1);
  expect(sends[0].url).toBe("/api/lanflow/rubber-bills/queue");
  expect(sends[0].payload).toEqual(event.payload);
});

test("new work arriving during admission drains without another recovery tick and keeps one upload active", async () => {
  const first = await fixture();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const commands: string[] = [];
  let active = 0, maximum = 0;
  const sync = runner(async (_url, init) => {
    active++; maximum = Math.max(maximum, active);
    const payload = JSON.parse(String(init?.body));
    commands.push(payload.commandId);
    if (commands.length === 1) { entered(); await gate; }
    active--;
    const current = (await queue.getPendingEvents(first)).find(event => event.payload.commandId === payload.commandId)!;
    return Response.json(row(current));
  });
  const running = sync.runRubberCentralQueue(client, owner);
  await started;
  const second = await fixture();
  const joined = sync.runRubberCentralQueue(client, owner);
  release();
  await Promise.all([running, joined]);
  expect(commands).toEqual([first.payload.commandId, second.payload.commandId]);
  expect(maximum).toBe(1);
  expect(await queue.getPendingEvents(first)).toHaveLength(2);
});

test("continuous new arrivals are capped at three rounds per flight", async () => {
  await fixture();
  let sends = 0;
  let sync!: ReturnType<typeof runner>;
  sync = runner(async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    const current = (await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch }))
      .find(event => event.payload.commandId === payload.commandId)!;
    sends++;
    await fixture();
    void sync.runRubberCentralQueue(client, owner);
    return Response.json(row(current));
  });
  await sync.runRubberCentralQueue(client, owner);
  expect(sends).toBe(3);
});

test("unchanged admitted pending status does not refetch business queries on each poll", async () => {
  const event = await fixture();
  await queue.updateSyncEvent({ ...event, centralAccepted: true } as queue.SyncEvent);
  let invalidations = 0;
  const sync = runner(async () => Response.json(row(event)));
  await sync.runRubberCentralQueue({ invalidateQueries: async () => { invalidations++; } } as never, owner);
  expect(invalidations).toBe(0);
  expect(await queue.getPendingEvents(event)).toHaveLength(1);
});

for (const state of ['paused', 'retry_wait'] as const) {
  test(`server ${state} backoff avoids polling the same job every two seconds`, async () => {
    const event = await fixture();
    await queue.updateSyncEvent({ ...event, centralAccepted: true } as queue.SyncEvent);
    const started = Date.now();
    let reads = 0;
    const sync = runner(async () => { reads++; return Response.json({ ...row(event), state,
      nextAttemptAt: new Date(started + 60_000).toISOString() }); });
    await sync.runRubberCentralQueue(client, owner);
    const [retained] = await sync.rubberOwnerWork(owner);
    expect(retained.nextAttemptAt).toBeGreaterThanOrEqual(started + 30_000);
    expect(retained.nextAttemptAt).toBeLessThanOrEqual(Date.now() + 30_000);
    await sync.runRubberCentralQueue(client, owner);
    expect(reads).toBe(1);
    expect(retained.payload).toEqual(event.payload);
  });
}

test('explicit recovery can recheck an admitted receipt before its backoff without resubmitting it', async () => {
  const event = await fixture();
  await queue.updateSyncEvent({ ...event, centralAccepted: true, nextAttemptAt: Date.now() + 30_000 } as queue.SyncEvent);
  const methods: string[] = [];
  const sync = runner(async (_url, init) => { methods.push(init?.method ?? 'GET'); return Response.json(row(event, true)); });
  await sync.runRubberCentralQueue(client, owner);
  expect(methods).toEqual([]);
  await sync.runRubberCentralQueue(client, owner, true);
  expect(methods).toEqual(['GET']);
  expect(await queue.getPendingEvents(event)).toHaveLength(0);
});

for (const operation of ['create', 'update'] as const) test(`lost admission acknowledgement recovers the completed ${operation} receipt and releases waiting bills`, async () => {
  const stuck = await fixture();
  if (operation === 'update') {
    stuck.operation = 'update';
    stuck.serverId = server;
    stuck.payload = { ...stuck.payload, operation, expectedRevisionNo: 1 };
  }
  const waiting = await fixture();
  await queue.updateSyncEvent({ ...stuck, serverSubmissionAttempted: true });
  const requests: string[] = [];
  const sync = runner(async (url, init) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET') {
      const id = new URL(url, 'https://example.test').searchParams.get('commandId');
      requests.push(`GET:${id}`);
      const receipt = row(stuck, true);
      receipt.result!.revisionNo = operation === 'update' ? 2 : 1;
      return Response.json(receipt);
    }
    const payload = JSON.parse(String(init?.body));
    requests.push(`POST:${payload.commandId}`);
    // Locked-bill admission can return 503 before finding an existing terminal receipt.
    if (payload.commandId === stuck.payload.commandId) return Response.json({}, { status: 503 });
    return Response.json(row(waiting, true));
  });
  await sync.runRubberCentralQueue(client, owner);
  expect((await sync.rubberOwnerWork(owner)).map(event => event.id)).toEqual([]);
  expect(requests).toEqual([`GET:${stuck.payload.commandId}`, `POST:${waiting.payload.commandId}`]);
});

test("a previously unacknowledged locked edit releases the following bill on pending approval", async () => {
  const first = await independentBill(7);
  const edit = { ...first, operation: "update" as const, serverId: server, serverSubmissionAttempted: true,
    payload: { ...first.payload, operation: "update", expectedServerId: server, expectedRevisionNo: 2 } };
  await queue.updateSyncEvent(edit);
  const next = await independentBill(8);
  const requests: string[] = [];
  const sync = runner(async (_url, init) => {
    if (init?.method !== "POST") {
      requests.push("lookup");
      return Response.json({}, { status: 404 });
    }
    const payload = JSON.parse(String(init.body));
    requests.push(payload.commandId);
    if (payload.commandId === edit.payload.commandId) {
      return Response.json({ ...row(edit, true), result: { commandId: payload.commandId,
        operation: "update", clientTempId: edit.id, status: "pending_approval", requestId: crypto.randomUUID() } });
    }
    const receipt = row(next, true);
    return Response.json({ ...receipt, result: { ...receipt.result, serverBillNo: next.payload.localBillNo + "-1" } });
  });
  const queryClient = new QueryClient();
  await sync.runRubberCentralQueue(queryClient, owner);
  expect(requests).toEqual(["lookup", edit.payload.commandId, next.payload.commandId]);
  expect(await sync.rubberOwnerWork(owner)).toHaveLength(0);
  queryClient.clear();
});

test('explicit receipt recovery preserves admission backoff for an unknown command', async () => {
  const event = await fixture();
  await queue.updateSyncEvent({ ...event, serverSubmissionAttempted: true, nextAttemptAt: Date.now() + 30_000 } as queue.SyncEvent);
  let requests = 0;
  const sync = runner(async () => { requests++; throw new Error('Do not resubmit unknown admission early'); });
  await sync.runRubberCentralQueue(client, owner, true);
  expect(requests).toBe(0);
  expect((await queue.getPendingEvents(event))[0].payload).toEqual(event.payload);
});

test('an absent lost admission receipt replays the unchanged command after revalidating the owner', async () => {
  const event = await fixture();
  await queue.updateSyncEvent({ ...event, serverSubmissionAttempted: true });
  const requests: string[] = [];
  const sync = runner(async (_url, init) => {
    requests.push(init?.method ?? 'GET');
    if (!init?.method) return Response.json({}, { status: 404 });
    expect(JSON.parse(String(init.body))).toEqual(event.payload);
    return Response.json(row(event, true));
  });
  await sync.runRubberCentralQueue(client, owner);
  expect(requests).toEqual(['GET', 'POST']);
  expect(await queue.getPendingEvents(event)).toHaveLength(0);
});

for (const outcome of ['unavailable', 'malformed', 'wrong-owner', 'wrong-product', 'account-changed'] as const) {
  test(`lost admission recovery preserves both bills on ${outcome}`, async () => {
    const event = await fixture();
    const waiting = await fixture();
    await queue.updateSyncEvent({ ...event, serverSubmissionAttempted: true });
    let reads = 0;
    let checks = 0;
    const sync = runner(async (_url, init) => {
      expect(init?.method).toBeUndefined();
      reads++;
      if (outcome === 'unavailable') return Response.json({}, { status: 503 });
      if (outcome === 'malformed') return Response.json({});
      if (outcome === 'account-changed') return Response.json({}, { status: 404 });
      return Response.json({ ...row(event, true), ...(outcome === 'wrong-owner'
        ? { actorUserId: server } : { productType: 'cassava' }) });
    }, async () => outcome !== 'account-changed' || ++checks === 1);
    await sync.runRubberCentralQueue(client, owner);
    expect(reads).toBe(1);
    const retained = await sync.rubberOwnerWork(owner);
    expect(retained.map(item => item.id)).toEqual([event.id, waiting.id]);
    expect(retained[0].payload).toEqual(event.payload);
    expect(retained[1].serverSubmissionAttempted).not.toBe(true);
  });
}

test('receipt recovery arriving during admission joins the owner flight without losing its wake', async () => {
  const admitted = await fixture();
  await queue.updateSyncEvent({ ...admitted, centralAccepted: true, nextAttemptAt: Date.now() + 30_000 } as queue.SyncEvent);
  const fresh = await fixture();
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const methods: string[] = [];
  const sync = runner(async (url, init) => {
    methods.push(init?.method ?? 'GET');
    if (init?.method === 'POST') { entered(); await gate; return Response.json(row(fresh)); }
    const id = new URL(url, 'https://example.test').searchParams.get('commandId');
    return Response.json(row(id === admitted.payload.commandId ? admitted : fresh, true));
  });
  const running = sync.runRubberCentralQueue(client, owner);
  await started;
  const joined = sync.runRubberCentralQueue(client, owner, true);
  release(); await Promise.all([running, joined]);
  expect(methods).toEqual(['POST', 'GET', 'GET']);
  expect(await queue.getPendingEvents(admitted)).toHaveLength(0);
});

for (const mismatch of ["actorUserId", "locationId", "clientTempId", "commandId", "emptyResult", "wrongRevision"] as const) {
  test(`uncertain central result ${mismatch} cannot acknowledge or replace an intent`, async () => {
    const event = await fixture();
    const result = row(event, true);
    if (mismatch === "emptyResult") result.result = {};
    else if (mismatch === "wrongRevision") { result.result!.revisionNo = 0; }
    else result[mismatch] = crypto.randomUUID();
    await runner(async () => Response.json(result)).runRubberCentralQueue(client, owner);
    const [retained] = await queue.getPendingEvents(event);
    expect(retained.payload).toEqual(event.payload);
  });
}

test("owner round drains another branch while a first branch has a transient failure", async () => {
  const first = await fixture();
  const second = await fixture(otherBranch);
  const sent: string[] = [];
  await runner(async (_url, init) => {
    const payload = JSON.parse(String(init?.body)); sent.push(payload.locationId);
    if (payload.locationId === branch) throw new Error("network unavailable");
    return Response.json(row(second, true));
  }).runRubberCentralQueue(client, owner);
  expect(sent).toEqual([branch, otherBranch]);
  expect(await queue.getPendingEvents(first)).toHaveLength(1);
  expect(await queue.getPendingEvents(second)).toHaveLength(0);
});

for (const failure of ["response", "network"] as const) {
  test(`a failed receipt read leaves unrelated same-branch admissions runnable (${failure})`, async () => {
    const admitted = await fixture();
    const fresh = await fixture();
    await queue.updateSyncEvent({ ...admitted, centralAccepted: true, nextAttemptAt: 1 } as queue.SyncEvent);
    await queue.updateSyncEvent({ ...fresh, nextAttemptAt: 2 } as queue.SyncEvent);
    const methods: string[] = [];
    const sync = runner(async (_url, init) => {
      methods.push(init?.method ?? "GET");
      if (init?.method === "POST") return Response.json(row(fresh, true));
      if (failure === "network") throw new Error("receipt read failed");
      return Response.json({}, { status: 503 });
    });
    await sync.runRubberCentralQueue(client, owner);
    expect(methods).toEqual(["GET", "POST"]);
    expect((await sync.rubberOwnerWork(owner)).map(({ id }) => id)).toEqual([admitted.id]);
  });
}

async function independentBill(sequence: number) {
  const event = await fixture();
  event.payload = { ...event.payload, localBillNo: String(sequence).padStart(4, "0") + "-261028-D01",
    billNumbering: { version: 1, issuerId: owner, date: "2026-10-28", sequence },
    inputMethod: "manual", billType: "บิลเครื่องชั่งเล็ก", formulaVersion: 2, deductionTotal: 0,
    purchaseFsc: { kind: "legacy", documents: [], sixCuts: false, basePrice: 20, rate: 1.5,
      price: 21.5, settingsRevision: 0, notice: DEFAULT_FSC_NOTICE },
    items: [{ itemType: "weigh", netWeight: 10, unitPrice: 5, totalAmount: 50 }] };
  await queue.updateSyncEvent(event);
  return event;
}

test("lost response allows independent numbered bills but blocks shared bases and stock deductions", async () => {
  const first = await independentBill(1);
  const second = await independentBill(2);
  const duplicate = await independentBill(1);
  const stock = await independentBill(3);
  await queue.updateSyncEvent({ ...stock, payload: { ...stock.payload, items: [{ itemType: "stock_deduction" }] } });
  const sent: string[] = [];
  const sync = runner(async (_, init) => {
    sent.push(JSON.parse(String(init?.body)).clientTempId);
    return Response.json({}, { status: 503 });
  });
  await sync.runRubberCentralQueue(client, owner);
  expect(sent).toEqual([first.id, second.id]);
  const third = await independentBill(4);
  await sync.runRubberCentralQueue(client, owner);
  expect(sent).toEqual([first.id, second.id, third.id]);
  expect((await sync.rubberOwnerWork(owner)).find(e => e.id === duplicate.id)?.serverSubmissionAttempted).toBeFalsy();
});

test("an unconfirmed admission still defers later commands in the same branch", async () => {
  await fixture();
  await fixture();
  let calls = 0;
  const sync = runner(async () => { calls++; return Response.json({}, { status: 503 }); });
  await sync.runRubberCentralQueue(client, owner);
  expect(calls).toBe(1);
  expect(await sync.rubberOwnerWork(owner)).toHaveLength(2);
});

test("a slow reply does not stop independent bills and at most four uploads overlap", async () => {
  const events = await Promise.all([1, 2, 3, 4, 5].map(independentBill));
  const sent: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const sync = runner(async (_, init) => {
    const id = JSON.parse(String(init?.body)).clientTempId;
    sent.push(id);
    if (sent.length <= 4) await gate;
    return Response.json(row(events.find(event => event.id === id)!));
  });
  const work = sync.runRubberCentralQueue(client, owner);
  try { await expect.poll(() => sent.length, { timeout: 1_000 }).toBe(4); }
  finally { release(); await work; }
  expect(sent).toHaveLength(5);
});

for (const product of ["cassava", "dried_cassava"]) test(`independent ${product} forms pass an unknown earlier receipt`, async () => {
  const first = await independentBill(1), second = await independentBill(2);
  for (const event of [first, second]) await queue.updateSyncEvent({ ...event, payload: {
    ...event.payload, productType: product, purchaseFsc: undefined } });
  let calls = 0;
  await runner(async () => { calls++; return Response.json({}, { status: 503 }); }).runRubberCentralQueue(client, owner);
  expect(calls).toBe(2);
});

for (const patch of [{ inputMethod: "ocr" }, { currencyPayment: { mode: "baht" } },
  { purchaseFsc: { kind: "fsc" } }, { operation: "update" }]) {
  test(`related purchase work stays ordered: ${JSON.stringify(patch)}`, async () => {
    await independentBill(1);
    const later = await independentBill(2);
    await queue.updateSyncEvent({ ...later, payload: { ...later.payload, ...patch } });
    let calls = 0;
    await runner(async () => { calls++; return Response.json({}, { status: 503 }); }).runRubberCentralQueue(client, owner);
    expect(calls).toBe(1);
  });
}

test("an unconfirmed admission does not block receipt reads for admitted commands", async () => {
  const first = await fixture();
  const admitted = await fixture();
  const later = await fixture();
  await queue.updateSyncEvent({ ...first, nextAttemptAt: 1 } as queue.SyncEvent);
  await queue.updateSyncEvent({ ...admitted, centralAccepted: true, nextAttemptAt: 2 } as queue.SyncEvent);
  await queue.updateSyncEvent({ ...later, nextAttemptAt: 3 } as queue.SyncEvent);
  const methods: string[] = [];
  const sync = runner(async (_url, init) => {
    methods.push(init?.method ?? "GET");
    return init?.method === "POST"
      ? Response.json({}, { status: 503 })
      : Response.json(row(admitted, true));
  });
  await sync.runRubberCentralQueue(client, owner);
  expect(methods).toEqual(["POST", "GET"]);
  expect((await sync.rubberOwnerWork(owner)).map(({ id }) => id)).toEqual([first.id, later.id]);
});

for (const done of [true, false]) test(`later admissions resume in the same flight after confirmation (done: ${done})`, async () => {
  const first = await fixture();
  const later = await fixture();
  const unrelated = await fixture(otherBranch);
  await queue.updateSyncEvent({ ...first, serverSubmissionAttempted: true, nextAttemptAt: Date.now() + 30_000 } as queue.SyncEvent);
  const sent: string[] = [];
  const sync = runner(async (url, init) => {
    const id = init?.method === 'POST' ? JSON.parse(String(init.body)).clientTempId
      : [first, later, unrelated].find(candidate => candidate.payload.commandId
        === new URL(url, 'https://example.test').searchParams.get('commandId'))!.id;
    sent.push(id);
    const event = [first, later, unrelated].find((candidate) => candidate.id === id)!;
    return Response.json(row(event, event.id !== first.id || done));
  });
  await sync.runRubberCentralQueue(client, owner);
  expect(sent).toEqual([unrelated.id]);
  const unresolved = (await sync.rubberOwnerWork(owner)).find(({ id }) => id === first.id)!;
  await queue.updateSyncEvent({ ...unresolved, nextAttemptAt: 1 } as queue.SyncEvent);
  await sync.runRubberCentralQueue(client, owner);
  expect(sent).toEqual([unrelated.id, first.id, later.id]);
});

test("account changes during upload do not reconcile the previous owner's work", async () => {
  const event = await fixture(); let account = true;
  await runner(async () => { account = false; return Response.json(row(event, true)); }, async () => account)
    .runRubberCentralQueue(client, owner);
  expect(await queue.getPendingEvents(event)).toHaveLength(1);
});

test("lost admission response reuses the exact identity after reconnect", async () => {
  const event = await fixture(); const commands: unknown[] = []; let attempt = 0;
  const methods: string[] = [];
  const sync = runner(async (url, init) => {
    methods.push(init?.method ?? 'GET');
    if (init?.method !== 'POST') {
      expect(new URL(url, 'https://example.test').searchParams.get('commandId')).toBe(event.payload.commandId);
      return Response.json(row(event, true));
    }
    commands.push(JSON.parse(String(init?.body)));
    if (attempt++ === 0) throw new Error("response lost after commit");
    return Response.json(row(event, true));
  });
  await sync.runRubberCentralQueue(client, owner);
  const [retained] = await queue.getPendingEvents(event);
  await queue.updateSyncEvent({ ...retained, nextAttemptAt: 0 } as queue.SyncEvent);
  await sync.runRubberCentralQueue(client, owner);
  expect(methods).toEqual(['POST', 'GET']);
  expect(commands).toEqual([event.payload]);
  expect(await queue.getPendingEvents(event)).toHaveLength(0);
});

test("old outcomes preserve a draft changed in another tab during the request", async () => {
  const event = await fixture();
  await runner(async () => {
    const [current] = await queue.getPendingEvents(event);
    await queue.updateSyncEvent({ ...current, payload: { ...current.payload, customerName: "Changed elsewhere" } });
    return Response.json(row(event, true));
  }).runRubberCentralQueue(client, owner);
  expect((await queue.getPendingEvents(event))[0].payload.customerName).toBe("Changed elsewhere");
});

test("new create returns after durable local commit without submitting business or waiting for POST", async () => {
  const event = await fixture(); await queue.removeSyncEvent(event.queueId!);
  const bill = { ...rubberBillFromSyncEvent(event, owner)!, revisionNo: 0 };
  let posts = 0;
  const hook = loadSourceModule<typeof import("../src/hooks/useRubberBills")>("src/hooks/useRubberBills.ts", purchaseContextDependencies({
    "@tanstack/react-query": { useQueryClient: () => client, useMutation: (options: { mutationFn: (v: unknown) => Promise<unknown> }) => ({ mutateAsync: options.mutationFn }) },
    "@/lib/idb-queue": queue,
    "@/lib/auth-fetch": { authFetch: async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") { posts++; return new Promise(() => {}); }
      return Response.json({ generation: 0, revisionNo: 0, queueVersion: 0, recordStatus: null });
    }, assertApiResponse: async () => {} },
    "sonner": { toast: {} },
  }), { navigator: { onLine: true } });
  const mutations = hook.useRubberBillMutations(branch, owner, { effectivePriceCap: 50 } as never);
  const saved = await mutations.addBill(bill);
  expect(saved.syncStatus).toBe("pending");
  expect(saved.serverSubmissionAttempted).toBe(true);
  expect(posts).toBe(0);
  const [accepted] = await queue.getPendingEvents(event);
  expect("committedLocalEvent" in saved ? saved.committedLocalEvent : undefined).toEqual(accepted);
  expect(accepted.payload.centralQueue).toBe(true);
  expect(accepted.payload.actorUserId).toBe(owner);
  expect(accepted.payload.expectedQueueVersion).toBe(0);
});

test("origin printing is serial and a branch change permanently skips retrospective printing", async () => {
  const event = await fixture();
  const next = await fixture();
  const bill = rubberBillFromSyncEvent(event, owner)!;
  bill.netTotal = 100;
  const prints = loadSourceModule<typeof import("../src/lib/rubber-bills/central-print")>("src/lib/rubber-bills/central-print.ts", purchaseContextDependencies({}), { navigator: { onLine: true } });
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const calls: string[] = [];
  const stop = prints.registerRubberQueuePrinter(owner, branch, async current => { calls.push(current.clientTempId); await gate; });
  prints.printAcceptedRubberReceipt(owner, branch, bill);
  prints.printAcceptedRubberReceipt(owner, branch, { ...bill, clientTempId: next.id });
  await Promise.resolve(); expect(calls).toEqual([event.id]);
  stop(); release(); await new Promise(resolve => setTimeout(resolve, 0));
  const stopAgain = prints.registerRubberQueuePrinter(owner, branch, async current => { calls.push(current.clientTempId); });
  await Promise.resolve(); expect(calls).toEqual([event.id]);
  stopAgain();
});

test("origin printing waits for a busy PDF and starts when idle", async () => {
  const event = await fixture(); const bill = rubberBillFromSyncEvent(event, owner)!; bill.netTotal = 100;
  const prints = loadSourceModule<typeof import("../src/lib/rubber-bills/central-print")>("src/lib/rubber-bills/central-print.ts", purchaseContextDependencies({}),
    { navigator: { onLine: true }, setTimeout });
  let busy = true, calls = 0;
  const stop = prints.registerRubberQueuePrinter(owner, branch, async () => { calls++; }, () => busy);
  prints.printAcceptedRubberReceipt(owner, branch, bill);
  await new Promise(resolve => setTimeout(resolve, 60)); expect(calls).toBe(0);
  busy = false;
  await expect.poll(() => calls, { intervals: [60] }).toBe(1);
  stop();
});

for (const casing of ["identical", "mixed"]) test(`two tabs can enqueue only one manager action for ${casing} UUID casing`, async () => {
  const first = runner(async () => Response.json({}));
  const second = runner(async () => Response.json({}));
  const outcomes = await Promise.allSettled([
    first.acceptRubberManagerCommand(owner, branch, server, "approve"),
    second.acceptRubberManagerCommand(owner, branch, casing === "mixed" ? server.toUpperCase() : server, "cancel"),
  ]);
  expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
  const events = await first.rubberOwnerWork(owner);
  expect(events).toHaveLength(1);
  expect(events[0].id).toBe(`request:${server}`);
  expect(events[0].payload.targetRequestId).toBe(server);
});

test("an existing mixed-case manager command still blocks a second action after upgrade", async () => {
  const sync = runner(async () => Response.json({}));
  await sync.acceptRubberManagerCommand(owner, branch, server, "cancel");
  const [event] = await sync.rubberOwnerWork(owner);
  const id = `request:${server.toUpperCase()}`;
  await queue.updateSyncEvent({ ...event, id, payload: { ...event.payload, clientTempId: id, targetRequestId: server.toUpperCase() } });
  await expect(Promise.resolve(sync.acceptRubberManagerCommand(owner, branch, server, "approve"))).rejects.toThrow("รอยืนยัน");
  expect(await sync.rubberOwnerWork(owner)).toHaveLength(1);
});

for (const action of ["approve", "cancel"] as const) {
  test(`manager ${action} commits one exact-target local command without waiting for a business POST`, async () => {
    const target = crypto.randomUUID(); let calls = 0;
    const sync = runner(async () => { calls++; throw new Error("No business POST expected during local acceptance"); });
    expect(await sync.acceptRubberManagerCommand(owner, branch, target, action)).toEqual({ queued: true });
    const [event] = await queue.getPendingEvents({ entity: "rubber_bills", ownerUserId: owner, locationId: branch });
    expect(event.payload.queueAction).toBe(action); expect(event.payload.targetRequestId).toBe(target);
    expect(event.id).toBe(`request:${target}`); expect(event.payload.actorUserId).toBe(owner);
    expect(calls).toBe(0);
    const duplicate = await sync.acceptRubberManagerCommand(owner, branch, target, action).then(() => "accepted", error => String(error.message));
    expect(duplicate).toContain("รอยืนยัน");
    expect(await queue.getPendingEvents(event)).toHaveLength(1);
  });
}

test("fair uploader round reserves a slot for another branch despite a large first-branch backlog", async () => {
  const first = await fixture(), second = await fixture(otherBranch);
  const sync = runner(async () => Response.json({}));
  const backlog = Array.from({ length: 100 }, () => ({ ...first }));
  expect(sync.fairRubberQueueRound([...backlog, second]).slice(0, 2).map(event => event.locationId)).toEqual([branch, otherBranch]);
  expect(sync.fairRubberQueueRound([...backlog, second])).toHaveLength(20);
});

test("a failed PDF handoff cannot replay business or prevent the next ready receipt", async () => {
  const first = await fixture(), second = await fixture(); const bill = rubberBillFromSyncEvent(first, owner)!; bill.netTotal = 100;
  const prints = loadSourceModule<typeof import("../src/lib/rubber-bills/central-print")>("src/lib/rubber-bills/central-print.ts", purchaseContextDependencies({}), { navigator: { onLine: true } });
  const calls: string[] = [];
  const stop = prints.registerRubberQueuePrinter(owner, branch, async current => {
    calls.push(current.clientTempId); if (calls.length === 1) throw new Error("PDF cancelled");
  });
  prints.printAcceptedRubberReceipt(owner, branch, bill); prints.printAcceptedRubberReceipt(owner, branch, { ...bill, clientTempId: second.id });
  await expect.poll(() => calls.length).toBe(2);
  expect(calls).toEqual([first.id, second.id]);
  expect(await queue.getPendingEvents(first)).toHaveLength(2); // Printing performs no queue/business mutation.
  stop();
});

test("PDF handoff awaits an asynchronous account check before delivery", async () => {
  let delivered = false;
  const hook = loadSourceModule<typeof import("../src/hooks/useSharePdf")>("src/hooks/useSharePdf.ts", purchaseContextDependencies({
    react: { useCallback: (callback: unknown) => callback, useRef: (current: unknown) => ({ current }),
      useEffect: () => {}, useState: (current: unknown) => [current, () => {}] },
    "@/lib/rubber-bills/print-receipt": { shareReceiptPdf: async (_html: string, _filename: string, options: { onBeforeHandoff: () => Promise<void> }) => {
      await options.onBeforeHandoff(); delivered = true; return "downloaded";
    } },
  }), { DOMException, requestAnimationFrame: (callback: () => void) => callback() });
  const result = await hook.useSharePdf().sharePdf(() => ({ html: "receipt", filename: "bill.pdf" }), async () => false);
  expect(result).toBe("cancelled"); expect(delivered).toBe(false);
});

test("manager-approved deletion atomically acknowledges its request command and tombstones the actual bill", async () => {
  const source = await fixture(); await queue.removeSyncEvent(source.queueId!);
  const request = "ad000000-0000-4000-8000-000000000098";
  const commandId = "ad000000-0000-4000-8000-000000000099";
  const storedRequest = request.toUpperCase();
  const { queueId: _previousId, ...base } = source;
  const event: queue.SyncEvent = { ...base, id: `request:${storedRequest}`, operation: "update", payload: {
    ...source.payload, operation: "update", commandId: commandId.toUpperCase(), idempotencyKey: commandId.toUpperCase(),
    clientTempId: `request:${storedRequest}`, queueAction: "approve", targetRequestId: storedRequest } };
  event.queueId = await queue.enqueueSyncEvent(event);
  const bill = rubberBillFromSyncEvent(source, owner)!;
  const snapshot = { billId: server, locationId: branch, serverBillNo: "R", serverReceivedAt: "2026-10-28T00:00:00Z", revisionNo: 1, bill, receipt: {} as never };
  await queue.putRubberBillReceiptSnapshots([snapshot]);
  const terminal = row(event, true);
  const sync = runner(async () => Response.json({ ...terminal, commandId, action: "approve", clientTempId: `request:${request}`,
    result: { status: "approved", commandId, operation: "delete", requestId: request, billId: server, syncResult: terminal.result } }));
  await sync.runRubberCentralQueue(client, owner);
  await queue.putRubberBillReceiptSnapshots([snapshot]);
  expect(await queue.getRubberBillReceiptSnapshots(branch)).toHaveLength(0);
  expect(await queue.getPendingEvents(event)).toHaveLength(0);
});
