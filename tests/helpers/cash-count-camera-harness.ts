import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import webpack from "webpack";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import type { Page } from "@playwright/test";

// Exercise the production camera, React lifecycle, modal and CSS without Auth/DB setup.
export async function buildCashCountCameraHarness() {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-camera-browser-"));
  const loader = join(directory, "typescript-loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText};`);
  const auth = join(directory, "auth.ts");
  writeFileSync(auth, `export const authFetch=fetch; export async function assertApiResponse(response){if(!response.ok)throw new Error((await response.json()).error)}`);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `
    import {useState} from "react";
    import {createRoot} from "react-dom/client";
    import {BankBalanceList} from "@/components/cash-counts/BankBalanceList";
    function App(){const [slots,setSlots]=useState([]);return <main className="p-4">
      <BankBalanceList sessionId="camera-session" slots={slots} onChange={setSlots} disabled={false}/>
      <button disabled={slots.some(s=>s.blocked||!s.value?.confirmed)}>ยืนยันและส่งผล</button>
    </main>};createRoot(document.getElementById("root")).render(<App/>);
  `);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({
      mode: "development", devtool: false, entry,
      output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: {
        "@/lib/auth-fetch": auth, "@": resolve("src"),
      } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) { reject(new Error("Browser compiler unavailable")); return; }
    compiler.run((error, stats) => compiler.close(() => {
      if (error || stats?.hasErrors()) reject(error ?? new Error(stats?.toString({ all: false, errors: true })));
      else accept();
    }));
  });
  const css = (await postcss([tailwindcss(resolve("tailwind.config.ts"))])
    .process(readFileSync("src/app/globals.css", "utf8"), { from: resolve("src/app/globals.css") })).css;
  const bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  return async (page: Page) => {
    await page.route("http://127.0.0.1:3000/**", (route) => {
      const pathname = new URL(route.request().url()).pathname;
      return route.fulfill(pathname === "/bundle.js" ? { contentType: "text/javascript; charset=utf-8", body: bundle }
        : pathname === "/style.css" ? { contentType: "text/css; charset=utf-8", body: css }
          : { contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>' });
    });
    await page.goto("http://127.0.0.1:3000/");
    await page.getByRole("button", { name: "เพิ่มบัญชี", exact: true }).click();
  };
}
