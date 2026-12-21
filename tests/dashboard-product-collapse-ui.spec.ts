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
    export const useDashboardSnapshot=()=>({data:{status:'ready',snapshotVersion:1,sourceVersion:1,summary:${JSON.stringify(summary)}}});
    export const useDashboardMoneyHistory=()=>({});
    export const authFetch=async()=>Response.json({intervalMinutes:10});
    export const assertApiResponse=async()=>{};
    export const toast={success:()=>{},error:()=>{}};
  `);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `
    import {useState} from 'react';import {createRoot} from 'react-dom/client';
    import {Dashboard} from '@/components/dashboard/Dashboard';
    function App(){const [branch,setBranch]=useState('a'),[flags,setFlags]=useState({rubber:true,cassava:true,dried_cassava:true}),[manager,setManager]=useState(true),[version,setVersion]=useState(0);
      window.controls={branch:setBranch,flags:setFlags,manager:setManager,refresh:setVersion};
      return <Dashboard selectedLocation={{id:branch,name:branch,purchaseUi:{...flags,revision:version}}} online canConfigureDashboard={manager} canRequestDashboardRefresh={false}/>;}
    createRoot(document.getElementById('root')).render(<App/>);
  `);
  const alias = Object.fromEntries(["@/hooks/useDashboardOverview", "@/lib/auth-fetch", "sonner"].map(name => [name, boundary]));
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
