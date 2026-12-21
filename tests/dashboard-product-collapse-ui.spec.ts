import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";
import { dashboardSummaryFixture } from "./helpers/dashboard-summary";

let bundle: string;
const products = ["rubber", "cassava", "dried_cassava"] as const;
const sections = [
  ["ภาพรวมบิลยาง", "แนวโน้มยาง"], ["ภาพรวมหัวมัน", "แนวโน้มหัวมัน"], ["ภาพรวมมันแห้ง", "แนวโน้มมันแห้ง"],
] as const;
type Controls = { flags: (value: Record<string, boolean>) => void; branch: (value: string) => void;
  manager: (value: boolean) => void; refresh: (value: number) => void };

test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-dashboard-collapse-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const summary = dashboardSummaryFixture(100);
  const receipts = { billCount: 0, netWeight: 0, rubberValue: 0 };
  summary.rubberRemaining.branchReceipts = { crossBranch: receipts, sameBranch: receipts };
  summary.cassava = { ...summary };
  summary.dried_cassava = { ...summary };
  const boundary = join(directory, "boundary.ts");
  writeFileSync(boundary, `
    export const useDashboardSnapshot=()=>({data:{status:'ready',snapshotVersion:1,sourceVersion:1,summary:{...${JSON.stringify(summary)},...window.kipTotals}}});
    export const useDashboardMoneyHistory=(branch,online,date,action,page)=>{
      (window.historyReads ??= []).push({branch,date,action,page});
      const failed=window.historyFailed || date==="2026-11-01";
      return {isError:failed, refetch:()=>{window.historyFailed=false;window.controls.refresh(101)},
        data:failed ? window.cachedHistory : {selectedDate:"2026-12-20",retentionDays:15,counts:{all:0,create:0,update:0,delete:0},rows:[]}};
    };
    export const authFetch=async(path,init)=>{
      if(path.startsWith('/api/lanflow/dashboard/approver-history?')){
        const params=new URLSearchParams(path.split('?')[1]);
        if(params.has('actor'))return Response.json({}, {status:503});
        return Response.json(window.approverSummary);
      }
      if(init?.method==='PUT'){
        (window.intervalWrites ??= []).push(JSON.parse(init.body));
        return Response.json(JSON.parse(init.body));
      }
      if(window.failInterval){window.failInterval=false;return Response.json({}, {status:503});}
      return Response.json({intervalMinutes:10});
    };
    export const assertApiResponse=async(response)=>{if(!response.ok)throw new Error("unavailable")};
    export const toast={success:()=>{},error:()=>{}};
    export default function dynamic(){return ()=>null;}
  `);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `
    import {useState} from 'react';import {createRoot} from 'react-dom/client';
    import {Dashboard} from '@/components/dashboard/Dashboard';
    import ApproverDialog from '@/components/dashboard/RubberApproverHistoryDialog';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    function App(){const [branch,setBranch]=useState('a'),[flags,setFlags]=useState({rubber:true,cassava:true,dried_cassava:true}),[manager,setManager]=useState(true),[version,setVersion]=useState(0);
      window.controls={branch:setBranch,flags:setFlags,manager:setManager,refresh:setVersion};
      return <Dashboard selectedLocation={{id:branch,name:branch,kipSettings:{visible:window.kipVisible},purchaseUi:{...flags,revision:version}}} online canConfigureDashboard={manager} canRequestDashboardRefresh={false}/>;}
    createRoot(document.getElementById('root')).render(window.approverSummary
      ? <QueryClientProvider client={new QueryClient()}><ApproverDialog online ownerScope="manager" onClose={()=>{}} /></QueryClientProvider>
      : <App/>);
  `);
  const alias = Object.fromEntries(["@/hooks/useDashboardOverview", "@/lib/auth-fetch", "sonner", "next/dynamic", "@/components/admin/HistoryRetentionSettings"].map(name => [name, boundary]));
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry,
      output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: { ...alias, "@": resolve("src") } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) return reject(new Error("Dashboard compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
});

test("a failed approver detail can return to the summary without closing the dialog", async ({ page }) => {
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => {
    const counts = { create: 1, update: 0, delete: 0 };
    Object.assign(window, { approverSummary: {
      retentionDays: 15, availableFrom: "2026-11-17", availableTo: "2026-12-01", totalPeople: 1, totalRows: 0,
      totals: { ...counts, all: 1 }, actor: null, locations: [], rows: [],
      people: [{ ...counts, id: "7e000000-0000-4000-8000-000000000001", name: "Manager", total: 1, latestAt: "2026-12-01T00:30:00Z" }],
    } });
  });
  await page.addScriptTag({ content: bundle });
  const details = page.getByRole("button", { name: /ดูรายการ/ });
  await details.click();
  await expect(page.getByRole("alert")).toContainText("unavailable");
  const back = page.getByRole("button", { name: /กลับหน้าสรุปผู้อนุมัติ/ });
  await expect(back).toBeVisible({ timeout: 1500 });
  await back.click();
  await expect(details).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a legacy snapshot does not invent a zero kip balance for a kip-enabled branch", async ({ page }) => {
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => { Object.assign(window, { kipVisible: true }); });
  await page.addScriptTag({ content: bundle });
  await expect(page.getByText("฿ 100", { exact: true })).toBeVisible();
  const zero = page.getByText("₭ 0", { exact: true });
  expect.soft(await zero.count()).toBe(0);
  const unavailable = page.getByText("ยังไม่มีผลคำนวณเงินกีบ");
  expect.soft(await unavailable.count()).toBe(1);
  await page.evaluate(() => {
    Object.assign(window, { kipTotals: { netCashFlowKip: 0, cashTodayKip: { income: 5000, expense: 5000, net: 0 } } });
    (window as unknown as { controls: Controls }).controls.refresh(1);
  });
  await expect(zero).toBeVisible();
  await expect(page.getByText(/รับ ₭ 5,000 .*จ่ายจริง ₭ 5,000/)).toBeVisible();
  await expect(unavailable).toHaveCount(0);
});

test("the interval editor can retry an unavailable read without reloading the whole dashboard", async ({ page }) => {
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => { Object.assign(window, { failInterval: true }); });
  await page.addScriptTag({ content: bundle });
  await expect(page.getByRole("heading", { name: "ประวัติรายการเงินล่าสุด" })).toBeVisible();
  const retry = page.getByRole("button", { name: "ลองโหลดรอบคำนวณใหม่" });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.getByRole("spinbutton")).toHaveValue("10");
  await expect(retry).toHaveCount(0);
});

test("clearing or entering an invalid interval cannot submit zero or a fraction", async ({ page }) => {
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: bundle });
  const input = page.getByRole("spinbutton");
  const save = page.getByRole("button", { name: "บันทึกรอบ" });
  await expect(input).toHaveValue("10");
  for (const value of ["", "9", "1441", "10.5"]) {
    await input.fill(value);
    expect.soft(await input.inputValue()).toBe(value);
    expect.soft(await save.isDisabled()).toBe(true);
  }
  await input.fill("1440");
  await save.click();
  expect(await page.evaluate(() => (window as unknown as { intervalWrites: unknown[] }).intervalWrites))
    .toEqual([{ intervalMinutes: 1440 }]);
});

test("failed history is distinct from an empty result and supports retry", async ({ page }) => {
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => { Object.assign(window, { historyFailed: true }); });
  await page.addScriptTag({ content: bundle });
  const empty = page.getByText("ยังไม่มีเหตุการณ์เงินในวันที่เลือก");
  await expect(page.getByRole("heading", { name: "ประวัติรายการเงินล่าสุด" })).toBeVisible();
  await expect(empty).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("โหลดประวัติรายการเงินไม่สำเร็จ");
  await page.getByRole("button", { name: "ลองใหม่" }).click();
  await expect(empty).toBeVisible();
});

test("an expired date hides cached history and can be cleared", async ({ page }) => {
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => {
    Object.assign(window, { cachedHistory: {
      counts: { all: 23, create: 23, update: 0, delete: 0 },
      rows: [{ id: "1", action: "create", kind: "income", title: "cached row", direction: "income",
        amount: 100, occurredAt: "2026-11-01T00:00:00Z" }],
    } });
  });
  await page.addScriptTag({ content: bundle });
  const date = page.getByLabel("วันที่เกิดเหตุการณ์");
  await date.fill("2026-11-01");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("cached row")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /แสดงทั้งหมด/ })).not.toContainText("23");
  await page.getByRole("button", { name: "ล้างตัวกรอง" }).click();
  await expect(date).toHaveValue("2026-12-20");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the first history query in a new branch never uses the previous filters", async ({ page }) => {
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: bundle });
  await page.getByLabel("วันที่เกิดเหตุการณ์").fill("2026-12-19");
  await page.getByRole("button", { name: /^แก้ไข/ }).click();
  await page.evaluate(() => (window as unknown as { controls: Controls }).controls.branch("b"));
  await expect(page.getByRole("heading", { name: "ภาพรวม · b" })).toBeVisible();
  const reads = await page.evaluate(() => (window as unknown as {historyReads: Array<{branch: string}>}).historyReads);
  expect(reads).toContainEqual({ branch: "a", date: "2026-12-19", action: "update", page: 1 });
  expect(reads.find(r => r.branch === "b")).toEqual({ branch: "b", date: null, action: "all", page: 1 });
});

for (const width of [375, 1280]) test(`dashboard resets product defaults and toggles independently at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.setContent('<div id="root"></div>');
  await page.addScriptTag({ content: bundle });
  for (let mask = 0; mask < 8; mask++) {
    const flags = Object.fromEntries(products.map((product, index) => [product, Boolean(mask & (1 << index))]));
    await page.evaluate(({ flags, mask }) => {
      const controls = (window as unknown as { controls: Controls }).controls;
      controls.flags(flags); controls.branch(`branch-${mask}`);
    }, { flags, mask });
    for (let index = 0; index < products.length; index++) {
      for (const title of sections[index]) {
        const region = page.getByRole("region", { name: title, exact: true });
        const toggle = region.getByRole("button").first();
        await expect(toggle).toHaveAttribute("aria-expanded", String(flags[products[index]]));
        await expect(region.getByText("ซ่อนในสาขา", { exact: true })).toHaveCount(flags[products[index]] ? 0 : 1);
        const content = page.locator(`[id="${await toggle.getAttribute("aria-controls")}"]`);
        if (flags[products[index]]) await expect(content).toBeVisible(); else await expect(content).toBeHidden();
        await toggle.focus(); await page.keyboard.press("Enter");
        await expect(toggle).toHaveAttribute("aria-expanded", String(!flags[products[index]]));
        await page.evaluate(() => (window as unknown as { controls: Controls }).controls.refresh(99));
        await expect(toggle).toHaveAttribute("aria-expanded", String(!flags[products[index]]));
        await page.keyboard.press("Space");
        await expect(toggle).toHaveAttribute("aria-expanded", String(flags[products[index]]));
      }
    }
  }
  await page.getByRole("region", { name: "ภาพรวมบิลยาง", exact: true }).getByRole("button").click();
  await expect(page.getByRole("region", { name: "แนวโน้มยาง", exact: true }).getByRole("button").first()).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() => (window as unknown as { controls: Controls }).controls.branch("reset-branch"));
  await expect(page.getByRole("region", { name: "ภาพรวมบิลยาง", exact: true }).getByRole("button")).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() => (window as unknown as { controls: Controls }).controls.flags({ rubber: false, cassava: true, dried_cassava: true }));
  for (const title of sections[0]) await expect(page.getByRole("region", { name: title, exact: true }).getByRole("button").first()).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("region", { name: "ภาพรวมบิลยาง", exact: true }).getByRole("button").click();
  await page.evaluate(() => (window as unknown as { controls: Controls }).controls.branch("hidden-reset-branch"));
  await expect(page.getByRole("region", { name: "ภาพรวมบิลยาง", exact: true }).getByRole("button")).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await page.setContent('<div id="root"></div>'); await page.addScriptTag({ content: bundle });
  await expect(page.getByRole("region", { name: "ภาพรวมบิลยาง", exact: true }).getByRole("button")).toHaveAttribute("aria-expanded", "true");
});

test("ordinary users still cannot see hidden product summaries or trends", async ({ page }) => {
  await page.setContent('<div id="root"></div>'); await page.addScriptTag({ content: bundle });
  await page.evaluate(() => {
    const controls = (window as unknown as { controls: Controls }).controls;
    controls.manager(false); controls.flags({ rubber: true, cassava: false, dried_cassava: false });
  });
  for (const title of [...sections[1], ...sections[2]]) await expect(page.getByRole("region", { name: title, exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "ภาพรวมบิลยาง", exact: true })).toBeVisible();
});

test("dashboard actual cash preserves fractional baht and displays kip as integers", async ({ page }) => {
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => { Object.assign(window, { kipVisible: true, kipTotals: {
    netCashFlow: -4000.25, cashToday: { income: 0, expense: 4000.25, net: -4000.25 },
    netCashFlowKip: -3900000, cashTodayKip: { income: 0, expense: 3900000, net: -3900000 },
  } }); });
  await page.addScriptTag({ content: bundle });
  await expect(page.getByText("฿ -4,000.25", { exact: true })).toBeVisible({ timeout: 1500 });
  await expect(page.getByText(/จ่ายจริง ฿ 4,000\.25/)).toBeVisible();
  await expect(page.getByText("₭ -3,900,000", { exact: true })).toBeVisible();
});
