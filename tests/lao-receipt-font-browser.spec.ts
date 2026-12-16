import { expect, test } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { receiptBrowserCode } from "./helpers/receipt-browser-code";

const code = receiptBrowserCode("laoPdf");
const html = '<!doctype html><html lang="lo"><head><style>body{width:72mm;font-size:18px}</style></head><body>ໃບຮັບຊື້ຢາງພາລາ<br><b>ນ້ຳໜັກສຸດທິ 1,000.00 ກກ.</b><br>ลูกค้าตัวอย่าง</body></html>';

async function prepare(page: import("@playwright/test").Page, fail = false) {
  const requested: string[] = [];
  await page.route("http://receipt.test/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
    requested.push(pathname);
    if (fail) return route.fulfill({ status: 200, contentType: "text/html", body: "login" });
    return route.fulfill({ contentType: "font/ttf", body: readFileSync(`public${pathname}`) });
  });
  await page.goto("http://receipt.test/");
  await page.addScriptTag({ content: code });
  return requested;
}

test("embeds Lao and Thai fonts in the production SVG PDF and removes its frame", async ({ page }) => {
  const requested = await prepare(page);
  const result = await page.evaluate(async html => {
    const svgImages: string[] = [];
    const original = CanvasRenderingContext2D.prototype.drawImage;
    Reflect.set(CanvasRenderingContext2D.prototype, "drawImage", function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (args[0] instanceof HTMLImageElement) svgImages.push(decodeURIComponent(args[0].src));
      return Reflect.apply(original, this, args);
    });
    const file = await Reflect.get(window, "laoPdf")(html, "lao-font-proof.pdf") as File;
    const data = Array.from(new Uint8Array(await file.arrayBuffer()));
    return { data, svg: svgImages[0], frames: document.querySelectorAll("iframe").length };
  }, html);
  expect(requested.sort()).toEqual(["/fonts/NotoSansLao.ttf", "/fonts/NotoSansThai-Bold.ttf", "/fonts/NotoSansThai-Regular.ttf"]);
  expect(result.svg).toContain("data:font/ttf;base64,");
  expect(result.svg).toContain("LanFlowReceiptLao");
  expect(result.frames).toBe(0);
  expect(new TextDecoder().decode(Uint8Array.from(result.data).slice(0, 8))).toBe("%PDF-1.4");
  mkdirSync("output/pdf/lao-production", { recursive: true });
  writeFileSync("output/pdf/lao-production/font-proof.pdf", Buffer.from(result.data));
  await test.info().attach("lao-font-proof.pdf", { body: Buffer.from(result.data), contentType: "application/pdf" });
});

test("rejects a login/invalid font response instead of sharing missing glyphs", async ({ page }) => {
  await prepare(page, true);
  const message = await page.evaluate(async html => {
    try { await Reflect.get(window, "laoPdf")(html, "invalid.pdf"); return "unexpected success"; }
    catch (error) { return (error as Error).message; }
  }, html);
  expect(message).toContain("ฟอนต์");
  expect(await page.locator("iframe").count()).toBe(0);
});

test("a damaged TTF cannot poison the font cache and block the next valid attempt", async ({ page }) => {
  await prepare(page);
  let requests = 0;
  await page.route("**/fonts/NotoSansLao.ttf", route => {
    requests++;
    const damaged = Buffer.alloc(12); damaged[1] = 1;
    return route.fulfill({ contentType: "font/ttf", body: requests === 1 ? damaged : readFileSync("public/fonts/NotoSansLao.ttf") });
  });
  const attempt = () => page.evaluate(async html => {
    try { const file = await Reflect.get(window, "laoPdf")(html, "retry.pdf") as File; return { size: file.size, error: "" }; }
    catch (error) { return { size: 0, error: (error as Error).message }; }
  }, html);
  expect((await attempt()).error).toContain("ฟอนต์");
  expect((await attempt()).size).toBeGreaterThan(1000);
  expect(requests).toBe(2);
});

test("cancels while fetching fonts and allows a fresh attempt", async ({ page }) => {
  await prepare(page);
  const result = await page.evaluate(async html => {
    const controller = new AbortController(); controller.abort();
    try { await Reflect.get(window, "laoPdf")(html, "cancelled.pdf", controller.signal); return "unexpected success"; }
    catch (error) { return (error as Error).name; }
  }, html);
  expect(result).toBe("AbortError");
  const size = await page.evaluate(async html => (await Reflect.get(window, "laoPdf")(html, "retry.pdf")).size, html);
  expect(size).toBeGreaterThan(1000);
});
