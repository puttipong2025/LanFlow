import { expect, test } from "@playwright/test";
import { receiptBrowserCode } from "./helpers/receipt-browser-code";
import { laoReceiptDocuments } from "./lao-receipt.fixture";

const fontPaths = ["/fonts/NotoSansLao.ttf", "/fonts/NotoSansThai-Regular.ttf", "/fonts/NotoSansThai-Bold.ttf"];

test("production anonymous font routes and real service-worker cache generate all Lao PDFs offline", async ({ page, context, request }) => {
  // Only static documents/assets and generated PDFs; no customer or branch data is written.
  for (const path of [...fontPaths, "/fonts/NotoSansLao-OFL.txt"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    if (path.endsWith(".ttf")) expect(Array.from((await response.body()).subarray(0, 4))).toEqual([0, 1, 0, 0]);
  }
  for (const path of ["/fonts/NotoSansLao.ttf/private", "/fonts/NotoSansLao-secret.ttf"]) {
    expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(307);
  }
  await page.goto("/offline.html");
  await page.evaluate(async () => { await navigator.serviceWorker.register("/sw.js"); await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 90_000 }).toBe(true);
  const assets = await page.evaluate(async () => {
    const response = await fetch("/offline-assets.json", { cache: "no-store" });
    const manifest = await response.json() as { assets: Array<{ url: string; revision: string }> };
    await (await caches.open("lanflow-offline-manifest")).put("/offline-assets.json", new Response(JSON.stringify(manifest)));
    return manifest.assets;
  });
  for (const path of fontPaths) expect(assets.some(asset => asset.url === path), path).toBe(true);
  // Match the application's readiness logic against revisioned Workbox cache entries.
  const ready = await page.evaluate(async assets => {
    const stores = await Promise.all((await caches.keys()).filter(key => key.startsWith("workbox-precache-")).map(key => caches.open(key)));
    return (await Promise.all(assets.map(async asset => {
      const url = new URL(asset.url, location.origin); url.searchParams.set("__WB_REVISION__", asset.revision);
      return (await Promise.all(stores.map(store => store.match(url.href)))).some(response => response?.ok);
    }))).every(Boolean);
  }, assets);
  expect(ready).toBe(true);
  await context.setOffline(true);
  await page.reload(); // Fresh page and font module cache; network is unavailable.
  await page.addScriptTag({ content: receiptBrowserCode("offlineLaoPdf") });
  for (const document of laoReceiptDocuments()) {
    const result = await page.evaluate(async ({ html, name }) => {
      const file = await Reflect.get(window, "offlineLaoPdf")(html, name + ".pdf") as File;
      return { size: file.size, header: new TextDecoder().decode((await file.arrayBuffer()).slice(0, 8)), online: navigator.onLine };
    }, document);
    expect(result.online).toBe(false); expect(result.header).toBe("%PDF-1.4"); expect(result.size).toBeGreaterThan(3000);
  }
});
