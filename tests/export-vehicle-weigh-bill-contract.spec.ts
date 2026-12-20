import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import * as React from "react";

import {
  canManageExportVehicleWeighBills,
  exportVehicleWeighBillErrorResponse,
  mapExportVehicleWeighBillDetail,
  parseCreateExportVehicleWeighBillPayload,
  parseDeleteExportVehicleWeighBillPayload,
  parseUpdateExportVehicleWeighBillPayload,
} from "../src/lib/server/export-vehicle-weigh-bill-response";
import type { AuthTokenPayload } from "../src/lib/server/auth";
import type { WexDetails, WexLineInput } from "../src/types/export-vehicle-weigh-bills";
import { loadSourceModule } from "./helpers/load-source-module";

const locationId = "11111111-1111-4111-8111-111111111111";
const rubberExportId = "22222222-2222-4222-8222-222222222222";
const carrierId = "44444444-4444-4444-8444-444444444444";

const line = {
  vehicleRegistration: "  กข   1234  ",
  carrierId: null,
  carrierName: null,
  inboundAt: "2026-08-24T01:00:00.000Z",
  inboundWeight: 1_000,
  outboundAt: "2026-08-24T02:00:00.000Z",
  outboundWeight: 1_500,
};

function auth(overrides: Partial<AuthTokenPayload> = {}): AuthTokenPayload {
  return {
    sub: "33333333-3333-4333-8333-333333333333",
    phone: "",
    name: "WEX contract actor",
    role: "admin",
    locationIds: [locationId],
    primaryLocationId: locationId,
    canAccessSystemManager: false,
    canAccessMoneyTransfer: false,
    canManageTimePayroll: false,
    canManageRubberExports: false,
    ...overrides,
  };
}

test("normalizes a valid create payload and rejects malformed vehicle evidence", () => {
  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [line],
    rubberExportIds: [rubberExportId],
  })).toEqual({
    locationId,
    lines: [{ ...line, vehicleRegistration: "กข 1234" }],
    rubberExportIds: [rubberExportId],
  });

  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [],
    rubberExportIds: [],
  })).toBeNull();
  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [line, { ...line, vehicleRegistration: "กข 1234" }],
    rubberExportIds: [],
  })).toBeNull();
  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{ ...line, outboundWeight: line.inboundWeight }],
    rubberExportIds: [],
  })).toBeNull();
  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{ ...line, outboundAt: line.inboundAt }],
    rubberExportIds: [],
  })).toBeNull();
  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [line],
    rubberExportIds: [rubberExportId, rubberExportId],
  })).toBeNull();
});

test("accepts an inbound-only weigh line with zero outbound weight", () => {
  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{
      ...line,
      outboundAt: null,
      outboundWeight: 0,
    }],
    rubberExportIds: [],
  })).toEqual({
    locationId,
    lines: [{
      ...line,
      vehicleRegistration: "กข 1234",
      outboundAt: null,
      outboundWeight: 0,
    }],
    rubberExportIds: [],
  });

  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{ ...line, outboundWeight: 0 }],
    rubberExportIds: [],
  })).toBeNull();
  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{ ...line, outboundAt: null }],
    rubberExportIds: [],
  })).toBeNull();
});

test("normalizes optional carriers and maps nullable carrier snapshots in detail", () => {
  const selected = parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{ ...line, carrierId, carrierName: "  ชื่อ   ที่ client ส่ง  " }],
    rubberExportIds: [],
  });
  expect(selected?.lines[0]).toMatchObject({
    carrierId,
    carrierName: "ชื่อ ที่ client ส่ง",
  });

  const manual = parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{ ...line, carrierName: "  ขนส่ง   กรอกเอง  " }],
    rubberExportIds: [],
  });
  expect(manual?.lines[0]).toMatchObject({ carrierId: null, carrierName: "ขนส่ง กรอกเอง" });

  const blank = parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{ ...line, carrierId: "", carrierName: "   " }],
    rubberExportIds: [],
  });
  expect(blank?.lines[0]).toMatchObject({ carrierId: null, carrierName: null });

  expect(parseCreateExportVehicleWeighBillPayload({
    locationId,
    lines: [{ ...line, carrierId: "not-a-uuid", carrierName: "ผู้ขนส่ง" }],
    rubberExportIds: [],
  })).toBeNull();

  expect(mapExportVehicleWeighBillDetail({
    id: locationId,
    wexNo: "WEX-20260824-001",
    locationId,
    locationName: "สาขาทดสอบ",
    revision: 1,
    vehicleCount: 1,
    rubberExportCount: 0,
    vehicleNetWeight: 500,
    reservedRubberWeight: 0,
    remainingWeight: 500,
    createdByName: "ผู้สร้าง",
    createdAt: line.inboundAt,
    updatedAt: line.outboundAt,
    lines: [{
      id: rubberExportId,
      sequenceNo: 1,
      vehicleRegistration: "กข 1234",
      carrierId,
      carrierName: "ชื่อจาก master",
      inboundAt: line.inboundAt,
      inboundWeight: 1_000,
      outboundAt: line.outboundAt,
      outboundWeight: 1_500,
      netWeight: 500,
    }],
    rubberExports: [],
  })?.lines[0]).toMatchObject({ carrierId, carrierName: "ชื่อจาก master" });
});

test("requires positive revisions for update and idempotent delete requests", () => {
  expect(parseUpdateExportVehicleWeighBillPayload({
    expectedRevision: 3,
    lines: [line],
    rubberExportIds: [],
  })).toEqual({
    expectedRevision: 3,
    lines: [{ ...line, vehicleRegistration: "กข 1234" }],
    rubberExportIds: [],
  });
  expect(parseUpdateExportVehicleWeighBillPayload({
    expectedRevision: 0,
    lines: [line],
    rubberExportIds: [],
  })).toBeNull();
  expect(parseDeleteExportVehicleWeighBillPayload({ expectedRevision: 2 }))
    .toEqual({ expectedRevision: 2 });
  expect(parseDeleteExportVehicleWeighBillPayload({ expectedRevision: 1.5 })).toBeNull();
});

test("allows assigned admins and system managers while preserving delete authority", () => {
  expect(canManageExportVehicleWeighBills(auth(), locationId)).toBe(true);
  expect(canManageExportVehicleWeighBills(auth({ locationIds: [] }), locationId)).toBe(false);
  expect(canManageExportVehicleWeighBills(auth({ role: "user" }), locationId)).toBe(false);
  expect(canManageExportVehicleWeighBills(auth({
    role: "admin",
    locationIds: [],
    canAccessSystemManager: true,
  }), locationId)).toBe(true);
  expect(canManageExportVehicleWeighBills(auth({ role: "user", locationIds: [], canAccessSystemManager: true }), locationId)).toBe(false);
});

test("maps frozen WEX failures to the HTTP contract", async () => {
  const cases = [
    ["WEX_INVALID_LINES", 400],
    ["WEX_FORBIDDEN", 403],
    ["WEX_NOT_FOUND", 404],
    ["WEX_STALE_REVISION", 409],
    ["WEX_REX_RESERVED", 409],
    ["WEX_REX_INELIGIBLE", 409],
    ["WEX_CARRIER_INELIGIBLE", 409],
    ["WEX_OVERWEIGHT", 409],
    ["WEX_INCOMPLETE_WEIGHING", 409],
    ["WEX_RESERVATION_LOCKED", 409],
  ] as const;

  for (const [message, status] of cases) {
    const response = exportVehicleWeighBillErrorResponse(message);
    expect(response.status).toBe(status);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
    expect(await response.json()).toEqual({ error: message });
  }
});

const wexId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const receipt = { id: wexId, wexNo: "WEX-20260824-001", revision: 1 };

test("WEX form permits exact decimal capacity and blocks one hundredth overweight", async () => {
  const errors: string[] = [];
  let submitted = 0;
  const { ExportVehicleWeighBillFormModal } = loadSourceModule<typeof import("../src/components/rubber-bills/ExportVehicleWeighBillFormModal")>(
    "src/components/rubber-bills/ExportVehicleWeighBillFormModal.tsx", {
      react: {
        ...React,
        useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial,
          (value: unknown) => { if (typeof value === "string") errors.push(value); }],
        useEffect: () => {}, useMemo: (calculate: () => unknown) => calculate(),
        useRef: (current: unknown) => ({ current }), useId: () => "wex-capacity-test",
      },
    },
  );
  for (const reservedWeight of [0.31, 0.3]) {
    const rubberExports = [
      { rubberExportId, exportNo: "REX-FIRST", currentWeight: 0.1 },
      { rubberExportId: carrierId, exportNo: "REX-SECOND", currentWeight: reservedWeight === 0.3 ? 0.2 : 0.21 },
    ];
    const details: WexDetails = {
      ...receipt, locationId, locationName: "สาขาทดสอบ", createdByName: "ผู้สร้าง",
      createdAt: line.inboundAt, updatedAt: line.outboundAt,
      vehicleCount: 1, rubberExportCount: 2, vehicleNetWeight: 0.3,
      reservedRubberWeight: reservedWeight, remainingWeight: 0.3 - reservedWeight,
      lines: [{ ...line, vehicleRegistration: "กข 1234", id: wexId, sequenceNo: 1,
        inboundWeight: 1_000, outboundWeight: 1_000.3, netWeight: 0.3 }],
      rubberExports,
    };
    const before = submitted;
    const view = ExportVehicleWeighBillFormModal({ details, locationName: details.locationName,
      online: true, rubberOptions: rubberExports.map((item) => ({ ...item, reservedByCurrentWex: true })),
      carriers: [], optionsLoading: false, optionsError: null, onRetryOptions: () => {}, onClose: () => {},
      onSubmit: async (payload) => {
        expect(parseCreateExportVehicleWeighBillPayload({ locationId, ...payload })).not.toBeNull();
        submitted++;
      },
    }) as React.ReactElement<{ children: React.ReactElement<{ onSubmit: (event: { preventDefault: () => void }) => Promise<void> }> }>;
    await view.props.children.props.onSubmit({ preventDefault: () => {} });
    expect.soft(submitted - before).toBe(reservedWeight === 0.3 ? 1 : 0);
  }
  expect(errors).toHaveLength(1);
});

test("WEX form retains stored weighing timestamps when only a plate is edited", async () => {
  const { ExportVehicleWeighBillFormModal } = loadSourceModule<typeof import("../src/components/rubber-bills/ExportVehicleWeighBillFormModal")>(
    "src/components/rubber-bills/ExportVehicleWeighBillFormModal.tsx", {
      react: {
        ...React,
        useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, () => {}],
        useEffect: () => {}, useMemo: (calculate: () => unknown) => calculate(),
        useRef: (current: unknown) => ({ current }), useId: () => "wex-stored-time-test",
      },
    },
  );
  for (const [inboundAt, outboundAt] of [
    ["2026-08-24T01:00:15.123456Z", "2026-08-24T02:00:45.654321Z"],
    ["2026-08-24T01:00:15.123455Z", "2026-08-24T01:00:15.123456Z"],
    [line.inboundAt, line.outboundAt],
  ]) {
    let writes = 0;
    const details: WexDetails = { ...receipt, locationId, locationName: "สาขาทดสอบ", createdByName: "ผู้สร้าง",
      createdAt: line.inboundAt, updatedAt: line.outboundAt, vehicleCount: 1, rubberExportCount: 0,
      vehicleNetWeight: 500, reservedRubberWeight: 0, remainingWeight: 500, rubberExports: [],
      lines: [{ ...line, vehicleRegistration: "กข 1234", id: wexId, sequenceNo: 1, netWeight: 500, inboundAt, outboundAt }],
    };
    const view = ExportVehicleWeighBillFormModal({ details, locationName: details.locationName,
      online: true, rubberOptions: [], carriers: [], optionsLoading: false, optionsError: null,
      onRetryOptions: () => {}, onClose: () => {}, onSubmit: async (payload) => {
        writes++;
        expect.soft(payload.lines[0]).toMatchObject({ inboundAt, outboundAt });
        expect(parseCreateExportVehicleWeighBillPayload({ locationId, ...payload })).not.toBeNull();
      },
    }) as React.ReactElement<{ children: React.ReactElement<{ onSubmit: (event: { preventDefault: () => void }) => Promise<void> }> }>;
    await view.props.children.props.onSubmit({ preventDefault: () => {} });
    expect.soft(writes).toBe(1);
  }
});

const listRow = {
  id: wexId,
  wex_no: receipt.wexNo,
  location_id: locationId,
  revision: 1,
  created_by_name: "ผู้สร้าง",
  created_at: "2026-08-24T01:00:00.123456+00:00",
  updated_at: line.outboundAt,
  locations: { name: "สาขาทดสอบ" },
  export_vehicle_weigh_lines: [{ net_weight: 0.3 }],
  export_vehicle_weigh_bill_reservations: [{ current_weight: "0.10" }, { current_weight: 0.2 }],
};

function wexListRoute(fetchPage: () => Promise<{ data: unknown; error: null }>, actor = auth()) {
  const query = {
    select: () => query, eq: () => query, order: () => query, limit: () => query, or: () => query,
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => fetchPage().then(resolve, reject),
  };
  return loadSourceModule<typeof import("../src/app/api/lanflow/export-vehicle-weigh-bills/route")>(
    "src/app/api/lanflow/export-vehicle-weigh-bills/route.ts", {
      "@/lib/server/auth": {
        requireAuth: async () => ({ ok: true, auth: actor, supabase: { from: () => query } }),
        hasSystemManagerAccess: () => false,
      },
    },
  );
}

test("WEX branch authorization and pagination recognize equivalent UUID letter cases", async () => {
  const branchId = "a1111111-1111-4111-8111-111111111111";
  const actor = auth({ sub: "b3333333-3333-4333-8333-333333333333", locationIds: [branchId] });
  expect.soft(canManageExportVehicleWeighBills(actor, branchId)).toBe(true);
  expect.soft(canManageExportVehicleWeighBills(actor, branchId.toUpperCase())).toBe(true);
  expect(canManageExportVehicleWeighBills(actor, carrierId)).toBe(false);
  let queries = 0;
  const route = wexListRoute(async () => {
    queries++;
    return { data: [{ ...listRow, location_id: branchId }, { ...listRow, id: rubberExportId, location_id: branchId }], error: null };
  }, actor);
  const pageRequest = (branch: string, cursor?: string) => {
    const params = new URLSearchParams({ locationId: branch, limit: "1" });
    if (cursor) params.set("cursor", cursor);
    return new NextRequest(`http://local/api/lanflow/export-vehicle-weigh-bills?${params}`);
  };
  const first = await route.GET(pageRequest(branchId));
  expect(first.status).toBe(200);
  const { nextCursor } = await first.json();
  const canonicalCursor = JSON.parse(Buffer.from(nextCursor, "base64url").toString("utf8"));
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const alternateCursor = encode({ ...canonicalCursor,
    ownerUserId: actor.sub.toUpperCase(), locationId: branchId.toUpperCase(), id: wexId.toUpperCase(),
  });
  expect.soft((await route.GET(pageRequest(branchId.toUpperCase(), nextCursor))).status).toBe(200);
  expect.soft((await route.GET(pageRequest(branchId, alternateCursor))).status).toBe(200);
  const beforeInvalid = queries;
  expect((await route.GET(pageRequest(branchId, encode({ ...canonicalCursor, ownerUserId: carrierId })))).status).toBe(400);
  expect((await route.GET(pageRequest(branchId, encode({ ...canonicalCursor, locationId: carrierId })))).status).toBe(400);
  expect((await route.GET(pageRequest(carrierId))).status).toBe(403);
  expect(queries).toBe(beforeInvalid);
});

function listRequest(cursor?: string) {
  const params = new URLSearchParams({ locationId, limit: "1" });
  if (cursor) params.set("cursor", cursor);
  return new NextRequest(`http://local/api/lanflow/export-vehicle-weigh-bills?${params}`);
}

test("WEX list distinguishes genuinely empty pages from unreadable results", async () => {
  let data: unknown = [];
  const route = wexListRoute(async () => ({ data, error: null }));
  const empty = await route.GET(listRequest());
  expect(empty.status).toBe(200);
  expect(await empty.json()).toMatchObject({ bills: [], hasMore: false, nextCursor: null });

  for (const invalid of [null, {}, [null], [{ ...listRow, location_id: carrierId }], [
    { ...listRow, created_at: "2026-02-31T01:00:00.123456Z" }, { ...listRow, id: rubberExportId },
  ], [{ ...listRow, export_vehicle_weigh_lines: [{ net_weight: null }] }]]) {
    data = invalid;
    const response = await route.GET(listRequest()).catch(() => null);
    expect.soft(response?.status).toBe(503);
    if (!response) continue;
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect.soft(await response.json()).toHaveProperty("error");
  }

  const disconnected = wexListRoute(async () => { throw new Error("internal transport failure"); });
  const response = await disconnected.GET(listRequest()).catch(() => null);
  expect.soft(response?.status).toBe(500);
  if (response) expect(await response.text()).not.toContain("internal transport failure");
});

test("WEX list keeps exact hundredths and returns a usable microsecond cursor", async () => {
  const nextRow = { ...listRow, id: rubberExportId, created_at: line.inboundAt };
  let data: unknown = [listRow, nextRow];
  const route = wexListRoute(async () => ({ data, error: null }));
  const first = await route.GET(listRequest());
  expect(first.status).toBe(200);
  const body = await first.json();
  expect.soft(body.bills).toMatchObject([{
    id: wexId, locationName: "สาขาทดสอบ", vehicleCount: 1, rubberExportCount: 2,
    vehicleNetWeight: 0.3, reservedRubberWeight: 0.3, remainingWeight: 0,
  }]);
  expect(body.hasMore).toBe(true);
  const cursor = JSON.parse(Buffer.from(body.nextCursor, "base64url").toString("utf8"));
  expect(cursor).toMatchObject({ id: wexId, createdAt: listRow.created_at });

  data = [nextRow];
  const next = await route.GET(listRequest(body.nextCursor));
  expect(next.status).toBe(200);
  expect(await next.json()).toMatchObject({ bills: [{ id: rubberExportId }], hasMore: false, nextCursor: null });
});

test("WEX detail rejects missing or mismatched records and preserves explicit not-found", async () => {
  const detail = {
    ...receipt, locationId, locationName: "สาขาทดสอบ",
    vehicleCount: 1, rubberExportCount: 1, vehicleNetWeight: 500, reservedRubberWeight: 100, remainingWeight: 400,
    lines: [{ ...line, vehicleRegistration: "กข 1234", id: carrierId, sequenceNo: 1, netWeight: 500 }],
    rubberExports: [{ rubberExportId, exportNo: "REX-TEST", currentWeight: 100 }],
    createdAt: line.inboundAt, updatedAt: line.outboundAt, createdByName: "ผู้สร้าง",
  };
  let data: unknown = detail;
  let error: { message: string } | null = null;
  const { detail: route } = mutationRoutes(async () => ({ data, error }));
  const getDetail = () => route.GET(new Request(`http://local/${wexId}`), {
    params: Promise.resolve({ wexId: wexId.toUpperCase() }),
  });

  const success = await getDetail();
  expect(success.status).toBe(200);
  expect(await success.json()).toMatchObject(detail);
  for (const invalid of [null, {}, { ...detail, id: rubberExportId }, { ...detail, lines: undefined },
    { ...detail, createdAt: "not-a-date" },
    { ...detail, vehicleNetWeight: null },
    { ...detail, lines: [{}] },
    { ...detail, lines: [{ ...detail.lines[0], inboundWeight: null }] },
    { ...detail, lines: [{ ...detail.lines[0], outboundAt: null }] },
    { ...detail, rubberExports: [{ ...detail.rubberExports[0], currentWeight: null }] },
    { ...detail, rubberExports: [{ ...detail.rubberExports[0], exportNo: undefined }] },
  ]) {
    data = invalid;
    const response = await getDetail();
    expect.soft(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect.soft(await response.json()).toHaveProperty("error");
  }

  data = {
    ...detail,
    vehicleNetWeight: "500.00", reservedRubberWeight: "100.00", remainingWeight: "400.00",
    lines: [{ ...detail.lines[0], inboundWeight: "1000.00", outboundWeight: "1500.00", netWeight: "500.00" }],
    rubberExports: [{ ...detail.rubberExports[0], currentWeight: "100.00" }],
  };
  expect(await (await getDetail()).json()).toMatchObject(detail);

  data = { ...detail, vehicleNetWeight: 0, reservedRubberWeight: 0, remainingWeight: 0, rubberExportCount: 0,
    lines: [{ ...detail.lines[0], outboundAt: null, outboundWeight: 0, netWeight: 0 }], rubberExports: [] };
  expect((await getDetail()).status).toBe(200);

  error = { message: "WEX_NOT_FOUND: ไม่พบบิลรถส่งออก" };
  expect((await getDetail()).status).toBe(404);
});

test("WEX options include sale records beyond Supabase's row limit", async () => {
  const sales = Array.from({ length: 1_001 }, (_, index) => ({
    rubber_export_id: `11111111-1111-4111-8111-${String(index).padStart(12, "0")}`,
    export_no: `REX-${index}`,
    current_weight: 100,
    reserved_by_current_wex: index === 1_000,
  }));
  const ranges: Array<[number, number]> = [];
  let failure: { from: number; message: string } | undefined;
  let replacementSales: { data: unknown } | undefined;
  let carrierRows: unknown = [{ id: carrierId, main_name: "ผู้ขนส่ง" }];
  const rpc = () => ({
    then: (resolve: (value: unknown) => unknown) => resolve({ data: sales.slice(0, 1_000), error: null }),
    range: (from: number, to: number) => {
      ranges.push([from, to]);
      if (failure?.from === from) {
        return Promise.resolve({ data: null, error: { message: failure.message } });
      }
      return Promise.resolve({
        data: replacementSales ? replacementSales.data : sales.slice(from, Math.min(to + 1, from + 1_000)),
        error: null,
      });
    },
  });
  const carriers = {
    select: () => carriers, eq: () => carriers, or: () => carriers, order: () => carriers,
    range: async () => ({ data: carrierRows, error: null }),
  };
  const route = loadSourceModule<typeof import("../src/app/api/lanflow/export-vehicle-weigh-bills/options/route")>(
    "src/app/api/lanflow/export-vehicle-weigh-bills/options/route.ts", {
      "@/lib/server/auth": {
        requireAuth: async () => ({ ok: true, auth: auth(), supabase: { rpc, from: () => carriers } }),
        hasSystemManagerAccess: () => false,
      },
    },
  );
  const getOptions = () => route.GET(new NextRequest(`http://local/options?locationId=${locationId}&wexId=${wexId}`));
  const response = await getOptions();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect.soft(body.rubberExports).toHaveLength(1_001);
  expect.soft(body.rubberExports.at(-1)).toMatchObject({ exportNo: "REX-1000", reservedByCurrentWex: true });
  expect(body.carriers).toEqual([{ carrierId, carrierName: "ผู้ขนส่ง" }]);
  expect(ranges.length).toBeGreaterThan(1);

  failure = { from: ranges[1][0], message: "database disconnected" };
  const incomplete = await getOptions();
  expect(incomplete.status).toBe(500);
  expect(await incomplete.text()).not.toContain(failure.message);

  failure = { from: 0, message: "WEX_FORBIDDEN: บิลรถส่งออกไม่อยู่ในสาขานี้" };
  expect((await getOptions()).status).toBe(403);

  failure = undefined;
  for (const data of [null, [{ ...sales[0], current_weight: null }], [{ ...sales[0], reserved_by_current_wex: "false" }]]) {
    replacementSales = { data };
    const invalid = await getOptions();
    expect.soft(invalid.status).toBe(500);
    expect.soft(await invalid.json()).toHaveProperty("error");
  }

  replacementSales = { data: [] };
  for (const rows of [null, [{ id: carrierId, main_name: null }]]) {
    carrierRows = rows;
    const invalid = await getOptions();
    expect.soft(invalid.status).toBe(500);
    expect.soft(await invalid.json()).toHaveProperty("error");
  }
  carrierRows = [];
  expect(await (await getOptions()).json()).toEqual({ rubberExports: [], carriers: [] });
});

function mutationRoutes(rpc: () => Promise<{ data: unknown; error: { message: string } | null }>) {
  const authorize = async () => ({ ok: true, auth: auth({ role: "super_admin" }), supabase: { rpc } });
  const dependencies = {
    "@/lib/server/auth": { requireAuth: authorize, requireSystemManager: authorize, hasSystemManagerAccess: () => true },
  };
  const collection = loadSourceModule<typeof import("../src/app/api/lanflow/export-vehicle-weigh-bills/route")>(
    "src/app/api/lanflow/export-vehicle-weigh-bills/route.ts", dependencies,
  );
  const detail = loadSourceModule<typeof import("../src/app/api/lanflow/export-vehicle-weigh-bills/[wexId]/route")>(
    "src/app/api/lanflow/export-vehicle-weigh-bills/[wexId]/route.ts", dependencies,
  );
  return { collection, detail };
}

function callMutation(
  routes: ReturnType<typeof mutationRoutes>,
  method: "POST" | "PATCH" | "DELETE",
  expectedRevision = 2,
  payload: { lines?: WexLineInput[]; rubberExportIds?: string[] } = {},
) {
  const params = Promise.resolve({ wexId: wexId.toUpperCase() });
  const request = new Request("http://local/api/lanflow/export-vehicle-weigh-bills", {
    method,
    body: JSON.stringify({ locationId, lines: [line], rubberExportIds: [], expectedRevision, ...payload }),
  });
  return method === "POST" ? routes.collection.POST(request) : routes.detail[method](request, { params });
}

test("WEX line validation rejects ambiguous or impossible dates and respects microseconds", async () => {
  const valid = { ...line, inboundAt: "2026-08-24T08:00:00.000001+07:00", outboundAt: "2026-08-24T01:00:00.000002Z" };
  const invalid = [
    { ...line, inboundAt: "2026-02-31T01:00:00Z" },
    { ...line, inboundAt: "2026-08-24T01:00:00" },
    { ...line, outboundAt: "2026-08-32T02:00:00Z" },
    { ...valid, outboundAt: "2026-08-24T01:00:00.000001Z" },
    { ...valid, outboundAt: "2026-08-24T01:00:00.000000Z" },
  ];
  for (const method of ["POST", "PATCH"] as const) {
    let calls = 0;
    const routes = mutationRoutes(async () => {
      calls++;
      return { data: { ...receipt, revision: method === "POST" ? 1 : 3 }, error: null };
    });
    for (const weighLine of invalid) {
      expect.soft((await callMutation(routes, method, 2, { lines: [weighLine] })).status).toBe(400);
    }
    expect.soft(calls).toBe(0);
    expect.soft((await callMutation(routes, method, 2, { lines: [valid] })).status)
      .toBe(method === "POST" ? 201 : 200);
    // The form normally sends millisecond UTC timestamps.
    expect((await callMutation(routes, method)).ok).toBe(true);
  }
});

test("WEX line validation preserves two-decimal weights and rejects duplicate sale UUIDs", async () => {
  for (const method of ["POST", "PATCH"] as const) {
    let calls = 0;
    const routes = mutationRoutes(async () => {
      calls++;
      return { data: { ...receipt, revision: method === "POST" ? 1 : 3 }, error: null };
    });
    for (const payload of [
      { lines: [{ ...line, inboundWeight: 0.0000000001 }] },
      { lines: [{ ...line, outboundWeight: 1_500.00000000001 }] },
      { rubberExportIds: [wexId, wexId.toUpperCase()] },
    ]) {
      expect.soft((await callMutation(routes, method, 2, payload)).status).toBe(400);
    }
    expect.soft(calls).toBe(0);
    const valid = await callMutation(routes, method, 2, {
      lines: [{ ...line, inboundWeight: 10_000_000.03, outboundWeight: 10_000_001.03 }],
      rubberExportIds: [wexId.toUpperCase(), rubberExportId],
    });
    expect.soft(valid.status).toBe(method === "POST" ? 201 : 200);
    const pending = await callMutation(routes, method, 2, {
      lines: [{ ...line, inboundWeight: 0.01, outboundWeight: 0, outboundAt: null }],
    });
    expect(pending.ok).toBe(true);
  }
});

test("WEX mutations only report success for matching database receipts", async () => {
  const cases = [
    { method: "POST", valid: receipt, invalid: [null, { ...receipt, revision: 2 }] },
    { method: "PATCH", valid: { ...receipt, revision: 3 }, invalid: [
      { ...receipt, revision: 2 }, { ...receipt, revision: 3, id: rubberExportId },
    ] },
    { method: "DELETE", valid: { id: wexId, wexNo: receipt.wexNo, status: "deleted" }, invalid: [
      { id: wexId, wexNo: receipt.wexNo, status: "active" },
      { id: rubberExportId, wexNo: receipt.wexNo, status: "deleted" },
    ] },
  ] as const;
  for (const { method, valid, invalid } of cases) {
    let data: unknown = valid;
    const routes = mutationRoutes(async () => ({ data, error: null }));
    const success = await callMutation(routes, method);
    expect(success.status).toBe(method === "POST" ? 201 : 200);
    expect(await success.json()).toEqual(valid);
    for (const invalidReceipt of invalid) {
      data = invalidReceipt;
      const failure = await callMutation(routes, method);
      expect.soft(failure.status).toBe(503);
      expect(failure.headers.get("Cache-Control")).toContain("no-store");
    }
  }
});

test("WEX mutations reject revisions above the database integer range before RPC", async () => {
  let calls = 0;
  const routes = mutationRoutes(async () => {
    calls++;
    return { data: null, error: null };
  });
  for (const method of ["PATCH", "DELETE"] as const) {
    expect.soft((await callMutation(routes, method, 2_147_483_648)).status).toBe(400);
  }
  expect(calls).toBe(0);
});

test("WEX mutations return controlled failures without internal error text", async () => {
  const internalError = "private RPC transport detail";
  const routes = mutationRoutes(async () => ({ data: null, error: { message: internalError } }));
  const rejected = mutationRoutes(async () => { throw new Error(internalError); });
  for (const method of ["POST", "PATCH", "DELETE"] as const) {
    for (const fixture of [routes, rejected]) {
      const response = await callMutation(fixture, method).catch(() => null);
      expect.soft(response?.status).toBe(500);
      if (!response) continue;
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect.soft(await response.text()).not.toContain(internalError);
    }
  }
});

test("migration enforces atomic reservation, server weight, sale lock, and permanent delete", () => {
  const sql = readFileSync(resolve(
    "supabase/migrations/20260824030000_export_vehicle_weigh_bills.sql",
  ), "utf8");

  expect(sql).toContain("create table public.export_vehicle_weigh_bills");
  expect(sql).toContain("create table public.export_vehicle_weigh_lines");
  expect(sql).toContain("carrier_id uuid references public.transport_staffs(id)");
  expect(sql).toContain("carrier_name text");
  expect(sql).toContain("s.record_status = 'active'");
  expect(sql).toContain("s.default_location_id is null or s.default_location_id = p_location_id");
  expect(sql).toContain("s.main_name");
  expect(sql).toContain("create table public.export_vehicle_weigh_bill_reservations");
  expect(sql).toMatch(/unique\s*\(rubber_export_id\)/i);
  expect(sql).toContain("private.next_document_sequence('WEX'");
  expect(sql).toContain("'WEX-' || to_char(v_wex_date, 'YYYYMMDD')");
  expect(sql).toMatch(/order by e\.id\s+for update/i);
  expect(sql).toContain("sum(e.current_weight)");
  expect(sql).toContain("sum(l.outbound_weight - l.inbound_weight)");
  expect(sql).toContain("WEX_OVERWEIGHT");
  expect(sql).toContain("WEX_REX_RESERVED");
  expect(sql).toContain("WEX_RESERVATION_LOCKED");
  expect(sql).toContain("create or replace function public.set_rubber_export_sold_out");

  const deleteFunction = sql.match(
    /create(?: or replace)? function public\.delete_export_vehicle_weigh_bill[\s\S]*?\n\$\$;/i,
  )?.[0] ?? "";
  const auditAt = deleteFunction.indexOf("insert into public.document_deletion_audits");
  const reservationsAt = deleteFunction.indexOf("delete from public.export_vehicle_weigh_bill_reservations");
  const linesAt = deleteFunction.indexOf("delete from public.export_vehicle_weigh_lines");
  const parentAt = deleteFunction.indexOf("delete from public.export_vehicle_weigh_bills");
  expect(auditAt).toBeGreaterThan(0);
  expect(reservationsAt).toBeGreaterThan(auditAt);
  expect(linesAt).toBeGreaterThan(reservationsAt);
  expect(parentAt).toBeGreaterThan(linesAt);
  expect(deleteFunction).not.toMatch(/update\s+public\.rubber_exports/i);
  expect(deleteFunction).toContain("document_kind = 'export_vehicle_weigh_bill'");
  expect(deleteFunction).toContain("'status', 'deleted'");

  const inboundOnlySql = readFileSync(resolve(
    "supabase/migrations/20260825010000_allow_inbound_only_wex.sql",
  ), "utf8");
  expect(inboundOnlySql).toContain("outbound_weight = 0 and outbound_at is null");
  expect(inboundOnlySql).toContain("when outbound_weight = 0 then 0::numeric");
  expect(inboundOnlySql).toContain("sum(l.net_weight)");
  expect(inboundOnlySql).toContain("private.enforce_complete_wex_before_reservation");
  expect(inboundOnlySql).toContain("WEX_INCOMPLETE_WEIGHING");

  const sharedCarrierSql = readFileSync(resolve(
    "supabase/migrations/20260826030000_wex_shared_carrier.sql",
  ), "utf8");
  expect(sharedCarrierSql).toContain("create or replace function private.normalized_export_vehicle_weigh_lines");
  expect(sharedCarrierSql).toContain("v_shared_carrier_id");
  expect(sharedCarrierSql).toContain("v_shared_carrier_name");
  expect(sharedCarrierSql).toContain("p_lines->0->>'carrierId'");
});

test("routes expose only the frozen active WEX contract", () => {
  const collection = readFileSync(resolve(
    "src/app/api/lanflow/export-vehicle-weigh-bills/route.ts",
  ), "utf8");
  const options = readFileSync(resolve(
    "src/app/api/lanflow/export-vehicle-weigh-bills/options/route.ts",
  ), "utf8");
  const detail = readFileSync(resolve(
    "src/app/api/lanflow/export-vehicle-weigh-bills/[wexId]/route.ts",
  ), "utf8");

  expect(collection).toContain("create_export_vehicle_weigh_bill");
  expect(options).toContain("get_export_vehicle_weigh_bill_options");
  expect(options).toContain('.from("transport_staffs")');
  expect(options).toContain('record_status", "active"');
  expect(options).toContain("default_location_id.is.null");
  expect(options).toContain("default_location_id.eq.${locationId}");
  expect(detail).toContain("get_export_vehicle_weigh_bill_detail");
  expect(detail).toContain("update_export_vehicle_weigh_bill");
  expect(detail).toContain("delete_export_vehicle_weigh_bill");
  expect(detail).not.toContain("sold_out_at");
  expect(`${collection}\n${options}\n${detail}`).not.toContain("deletion-history");
});
