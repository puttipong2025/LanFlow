import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSourceModule } from "./helpers/load-source-module";
import { rubberBillFromSyncEvent } from "../src/lib/rubber-bills/local-feed";
import type { SyncEvent } from "../src/lib/idb-queue";
import { purchaseContextDependencies } from "./helpers/purchase-context";
import { queuePermissionBrowser } from "./helpers/queue-permission-browser";
import { execFileSync } from "node:child_process";

let css = "";
test.beforeAll(() => {
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css",
    "--content", "src/components/rubber-bills/RubberBillsTable.tsx,src/components/shared/SyncStatusBadge.tsx"], { encoding: "utf8" });
});

test("problem rows expose the full cause and enable editing only for correctable rejections", async ({ page }) => {
  const { RubberBillsTable } = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillsTable")>("src/components/rubber-bills/RubberBillsTable.tsx", {});
  const errorMessage = "ข้อมูลน้ำหนักไม่ถูกต้อง กรุณาตรวจสอบรายการชั่งก่อนส่งใหม่";
  const event: SyncEvent = {
    id: "local", entity: "rubber_bills", ownerUserId: "owner", locationId: "location",
    operation: "update", serverId: "71000000-0000-4000-8000-000000000021", timestamp: 1,
    status: "failed", failureHttpStatus: 400, errorMessage,
    payload: { clientTempId: "local", locationId: "location", expectedRevisionNo: 3, items: [] },
  };
  const bill = rubberBillFromSyncEvent(event, "owner")!;
  const noop = () => {};
  const props = { bills: [bill], page: 1, pageSize: 10, onPageChange: noop, onView: noop, onEdit: noop, onDelete: noop, onPrint: noop, onRetry: noop, onDiscardLocal: noop, onOpenOcrSourceImage: noop, retryDisabled: false, discardDisabled: false };
  await page.setContent(renderToStaticMarkup(createElement(RubberBillsTable, props)));
  await expect(page.getByRole("button", { name: "แก้ไข", exact: true })).toBeEnabled();
  await expect(page.getByText(errorMessage, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "ทิ้งรายการค้างในเครื่อง", exact: true })).toBeEnabled();
  await page.setContent(renderToStaticMarkup(createElement(RubberBillsTable, { ...props, bills: [{ ...bill, canCorrectSyncFailure: false }] })));
  await expect(page.getByRole("button", { name: "ทิ้งรายการค้างในเครื่องก่อนแก้ไขหรือลบ", exact: true })).toBeDisabled();
});

for (const product of ["rubber", "cassava", "dried_cassava"] as const) for (const width of [375, 1280]) {
  test(`permission failure uses the existing retry control and preserves action locks (${product}, ${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    const { RubberBillsTable } = loadSourceModule<typeof import("../src/components/rubber-bills/RubberBillsTable")>(
      "src/components/rubber-bills/RubberBillsTable.tsx", purchaseContextDependencies({}, product));
    const event: SyncEvent = { id: "permission-draft", entity: "rubber_bills", ownerUserId: "owner", locationId: "location",
      operation: "create", timestamp: 1, status: "failed", failureHttpStatus: 403,
      failureCode: "PURCHASE_CORRECTION_FORBIDDEN", serverSubmissionAttempted: false,
      errorMessage: "ไม่มีสิทธิ์ส่งคำสั่งบิลนี้ กรุณาตรวจสิทธิ์แล้วลองใหม่",
      payload: { centralQueue: true, background: true, productType: product, clientTempId: "permission-draft",
        localBillNo: "L-PERMISSION", locationId: "location", items: [] } };
    const noop = () => {};
    const props = { bills: [rubberBillFromSyncEvent(event, "owner")!], page: 1, pageSize: 10,
      onPageChange: noop, onView: noop, onEdit: noop, onDelete: noop, onPrint: noop, onRetry: noop,
      onDiscardLocal: noop, onOpenOcrSourceImage: noop, retryDisabled: false, discardDisabled: false };
    await page.setContent(`<style>${css}</style>${renderToStaticMarkup(createElement(RubberBillsTable, props))}`);
    await expect(page.getByText(event.errorMessage!, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "ลองซิงก์อีกครั้ง", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "ทิ้งรายการค้างในเครื่องก่อนแก้ไขหรือลบ", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "กรุณาแก้ไขร่างจากคิวซิงก์กลาง", exact: true })).toBeDisabled();
    await page.screenshot({ path: info.outputPath(`permission-${product}-${width}.png`), fullPage: true });
    const pending = rubberBillFromSyncEvent({ ...event, status: "pending", serverSubmissionAttempted: true,
      errorMessage: undefined }, "owner")!;
    await page.setContent(renderToStaticMarkup(createElement(RubberBillsTable, { ...props, bills: [pending] })));
    await expect(page.getByText("รอยืนยันการรับงานจากเซิร์ฟเวอร์", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "ลองซิงก์อีกครั้ง", exact: true })).toHaveCount(0);
  });
}

test.describe("permission retry with the actual React hook and browser IndexedDB", () => {
  let chunks: Map<string, string>;
  test.beforeAll(async () => { test.setTimeout(90_000); chunks = await queuePermissionBrowser(); });
  test("a released tab retains unknown rejection, refresh preserves the draft and the existing button retries it", async ({ page }) => {
    let released = true, permitted = false, accountValid = true, posts = 0;
    const payloads: Record<string, unknown>[] = [];
    let receipt: Record<string, unknown> | null = null;
    await page.route("https://queue-permission.test/**", async route => {
      const request = route.request(), url = new URL(request.url());
      const chunk = chunks.get(url.pathname);
      if (chunk) return route.fulfill({ contentType: "text/javascript", body: chunk });
      if (url.pathname === "/api/auth/me") return route.fulfill({ json: { profile: {
        id: accountValid ? "ad000000-0000-4000-8000-000000000001" : "other", role: "admin",
        locationIds: ["ad000000-0000-4000-8000-000000000002"],
      } } });
      if (url.pathname === "/api/lanflow/rubber-bills/queue") {
        if (request.method() === "GET") return route.fulfill({ status: receipt ? 200 : 404, json: receipt ?? {} });
        posts++;
        const payload = request.postDataJSON(); payloads.push(payload);
        if (permitted) {
          receipt = { commandId: payload.commandId, actorUserId: payload.actorUserId, locationId: payload.locationId,
            clientTempId: payload.clientTempId, action: payload.operation, state: "queued", version: 1, attempts: 0,
            acceptedAt: "2026-12-24T00:00:00Z", nextAttemptAt: "2026-12-24T00:00:00Z", errorCode: null,
            result: null, completedAt: null, canRetire: false };
          return route.fulfill({ status: 202, json: receipt });
        }
        return route.fulfill({ status: 403, json: { ...payload, productType: "rubber", status: "failed",
          errorCode: "PURCHASE_CORRECTION_FORBIDDEN", errorMessage: "ไม่มีสิทธิ์ส่งคำสั่งบิลนี้ กรุณาตรวจสิทธิ์แล้วลองใหม่" } });
      }
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<meta charset="utf-8"><style>${css}</style><div id="root"></div><script src="/assets/${released ? "released" : "current"}.js"></script>` });
    });
    await page.goto("https://queue-permission.test/");
    await expect(page.getByText("รอยืนยันการรับงานจากเซิร์ฟเวอร์", { exact: true })).toBeVisible();
    expect(posts).toBe(1);
    released = false;
    await page.reload();
    await expect(page.getByText("ไม่มีสิทธิ์ส่งคำสั่งบิลนี้ กรุณาตรวจสิทธิ์แล้วลองใหม่", { exact: true })).toBeVisible();
    expect(posts).toBe(2);
    await page.reload();
    await expect(page.getByRole("button", { name: "ลองซิงก์อีกครั้ง", exact: true })).toBeVisible();
    expect(posts).toBe(2);
    accountValid = false;
    await page.getByRole("button", { name: "ลองซิงก์อีกครั้ง", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("กรุณาตรวจบัญชีและสิทธิ์ก่อนลองใหม่");
    expect(posts).toBe(2);
    accountValid = true;
    await page.getByRole("button", { name: "ลองซิงก์อีกครั้ง", exact: true }).click();
    await expect.poll(() => posts).toBe(3);
    await expect(page.getByRole("button", { name: "ลองซิงก์อีกครั้ง", exact: true })).toBeEnabled();
    permitted = true;
    await page.getByRole("button", { name: "ลองซิงก์อีกครั้ง", exact: true }).click();
    await expect(page.getByText("เซิร์ฟเวอร์รับแล้ว รอประมวลผล", { exact: true })).toBeVisible();
    expect(posts).toBe(4);
    expect(payloads.every(payload => JSON.stringify(payload) === JSON.stringify(payloads[0]))).toBe(true);
    await page.reload();
    await expect(page.getByText("เซิร์ฟเวอร์รับแล้ว รอประมวลผล", { exact: true })).toBeVisible();
    expect(posts).toBe(4);
  });
});
