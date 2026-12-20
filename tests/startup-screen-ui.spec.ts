import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import ts from "typescript";

let bundle: string;
let css: string;

test.beforeAll(async () => {
  test.setTimeout(90_000);
  const directory = mkdtempSync(join(tmpdir(), "lanflow-startup-"));
  const file = (name: string, body: string) => {
    const path = join(directory, name);
    writeFileSync(path, body);
    return path;
  };
  const loader = file("loader.cjs", `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  // Execute the production readiness effects; only data/network hooks are replaced.
  const source = readFileSync("src/components/LanFlowApp.tsx", "utf8");
  const ast = ts.createSourceFile("LanFlowApp.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function readinessEffect(name: string) {
    const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name) as ts.FunctionDeclaration;
    const statement = declaration.body!.statements.find(node => ts.isExpressionStatement(node)
      && ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === "useEffect"
      && node.expression.arguments[0]?.getText(ast).includes("onReadyChange")) as ts.ExpressionStatement;
    return (statement.expression as ts.CallExpression).arguments[0].getText(ast);
  }
  const businessReadiness = readinessEffect("BusinessLanFlowApp");
  const userReadiness = readinessEffect("UserTimePayrollApp");
  const auth = file("auth.ts", `import {useSyncExternalStore} from 'react';import {useOnlineStatus} from '@/hooks/useOnlineStatus';
    const refreshProfile=async()=>window.refreshStartupProfile?.()??false;
    let state={isLoading:true,isAuthenticated:false,mode:'signed_out',profile:null,refreshProfile};const listeners=new Set();
    window.setStartupAuth=patch=>{state={...state,...patch};if(state.isAuthenticated&&!state.profile)state.profile={id:'account-a',role:'admin',locationIds:[]};listeners.forEach(fn=>fn())};
    export const useAuthContext=()=>{useOnlineStatus();return useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>state)};`);
  const app = file("app.tsx", `import {useEffect,useState} from 'react';import {useAuthContext} from '@/components/AuthProvider';
    import {LanFlowApp as ActualApp} from '@/components/LanFlowApp.tsx';
    export function LanFlowApp(props){const {profile}=useAuthContext();return window.useRealBootstrap?<ActualApp {...props}/>:<Shell key={profile.id+profile.role} role={profile.role} {...props}/>}
    function Shell({onReadyChange,role}){const [ready,setReady]=useState(false);const [failed,setFailed]=useState(false);
      useEffect(()=>{window.finishStartup=()=>setReady(true);window.restartStartup=()=>setReady(false);
        window.failStartup=()=>{setFailed(true);setReady(true)}},[]);
      useEffect(()=>{const isLoaded=ready,bootstrapFailed=failed,state=failed?'error':ready?'ready':'loading',online=navigator.onLine;
        if(role==='user')(${userReadiness})();else (${businessReadiness})();},[ready,failed,onReadyChange,role]);
      return failed?<p role='alert'>โหลดข้อมูลเริ่มต้นไม่สำเร็จ</p>:ready?<button onClick={e=>e.currentTarget.textContent='ใช้งานแล้ว'}>เริ่มใช้งาน</button>:null}`);
  const entry = file("entry.tsx", `import {createRoot} from 'react-dom/client';import Home from '@/app/page';
    import {bootstrapBrowserApproval} from '@/lib/browser-bootstrap';
    window.startBrowserApproval=bootstrapBrowserApproval;
    createRoot(document.getElementById('root')).render(<Home/>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry,
      output: { path: directory, filename: "bundle.js", publicPath: "/" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: {
        "@/components/AuthProvider": auth, "@/components/LanFlowApp$": app,
        "@/hooks/useBrowserApprovals": file("approvals.ts", "export const useBrowserApprovals=()=>({total:0,byLocation:{}})"),
        "@/hooks/useActionableBadges": file("badges.ts", "export const useActionableBadges=()=>({counts:{}})"),
        "@/hooks/useBranchCreateGuard": file("branch-guard.ts", "export const useBranchCreateGuard=()=>({})"),
        "@/hooks/useRubberWeightAlert": file("weight-alert.ts", "export const useRubberWeightAlert=()=>({})"),
        "@/hooks/useCashCountLocks": file("cash-locks.ts", "export const useCashCountLocks=()=>({states:[]})"),
        "@/hooks/useRubberBillOcrQueue": file("ocr-queue.ts", "export const useRubberBillOcrQueue=()=>({})"),
        "@/hooks/useLanFlowOfflineSyncCoordinator": file("sync.ts", "export const useLanFlowOfflineSyncCoordinator=()=>({})"),
        "@/lib/pwa-app-shell": file("shell.ts", "export const cacheAuthenticatedAppShell=async()=>{};"),
        "next/navigation": file("router.ts", "const router={replace:path=>window.startupRedirect=path};export const useRouter=()=>router;"),
        "next/dynamic": file("dynamic.ts", "export default ()=>()=>null;"), "@": resolve("src"),
      } }, module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  css = (await postcss([tailwindcss(resolve("tailwind.config.ts"))]).process(
    readFileSync("src/app/globals.css", "utf8") + readFileSync("src/app/startup.css", "utf8"), { from: undefined },
  )).css;
});

test.beforeEach(async ({ page }) => {
  await page.route("https://startup.test/**", route => route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>' }));
  await page.goto("https://startup.test/");
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: bundle + "\n//# sourceURL=lanflow-startup-fixture.js" });
  await expect(page.getByRole("status")).toContainText("กำลังเตรียมพร้อม");
});

test("authentication and bootstrap keep one drawing, then reveal an immediately usable app", async ({ page }) => {
  const screen = await page.locator(".startup-screen").elementHandle();
  await page.evaluate("window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})");
  await expect(page.locator("[inert]")).toHaveCount(1);
  expect(await screen!.evaluate(node => node === document.querySelector(".startup-screen"))).toBe(true);
  await expect(page.getByRole("button", { name: "เริ่มใช้งาน" })).toHaveCount(0);
  await page.screenshot({ path: "output/startup-desktop.png", animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "output/startup-mobile.png", animations: "disabled" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate("window.finishStartup()");
  await page.getByRole("button", { name: "เริ่มใช้งาน" }).click();
  await expect(page.getByRole("button", { name: "ใช้งานแล้ว" })).toBeVisible();
  await expect(page.locator(".startup-screen")).toBeHidden();
});

test("reduced motion shows the completed logo and also dismisses the overlay", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".startup-screen__outline")).toHaveCSS("stroke-dashoffset", "0px");
  await expect(page.locator(".startup-screen__dots i").first()).toHaveCSS("animation-name", "none");
  await expect(page.locator(".startup-screen__wordmark")).toHaveCSS("opacity", "1");
  await page.evaluate("window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})");
  await page.waitForFunction("typeof window.finishStartup === 'function'");
  await page.evaluate("window.finishStartup()");
  await expect(page.locator(".startup-screen")).toBeHidden();
});

test("signed-out offline startup reveals the existing offline message", async ({ page }) => {
  await page.context().setOffline(true);
  await page.evaluate("window.setStartupAuth({isLoading:false})");
  await expect(page.getByRole("heading", { name: "ออฟไลน์และออกจากระบบแล้ว" })).toBeVisible();
  await expect(page.locator(".startup-screen")).toBeHidden();
  expect(await page.evaluate("window.startupRedirect")).toBeUndefined();
});

test("online signed-out startup retains the logo while redirecting to login", async ({ page }) => {
  await page.evaluate("window.setStartupAuth({isLoading:false})");
  await page.waitForFunction("window.startupRedirect === '/login'");
  await expect(page.getByRole("status")).toBeVisible();
});

test("signed-out offline startup continues to login when connectivity returns", async ({ page }) => {
  await page.context().setOffline(true);
  await page.evaluate("window.setStartupAuth({isLoading:false})");
  await expect(page.getByRole("heading", { name: "ออฟไลน์และออกจากระบบแล้ว" })).toBeVisible();
  expect(await page.evaluate("window.startupRedirect")).toBeUndefined();

  await page.context().setOffline(false);
  await expect(page.getByRole("heading", { name: "ออฟไลน์และออกจากระบบแล้ว" })).toHaveCount(0);
  await expect.poll(() => page.evaluate("window.startupRedirect"), { timeout: 2000 }).toBe("/login");
});

for (const [name, transition] of [
  ["bootstrap reload", "window.restartStartup()"],
  ["account switch", "window.setStartupAuth({profile:{id:'account-b',role:'admin',locationIds:[]}})"],
  ["role switch", "window.setStartupAuth({profile:{id:'account-a',role:'user',locationIds:[]}})"],
] as const) test(`startup returns during ${name} instead of revealing an empty page`, async ({ page }) => {
  await page.evaluate("window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})");
  await page.waitForFunction("typeof window.finishStartup === 'function'");
  await page.evaluate("window.finishStartup()");
  await expect(page.locator(".startup-screen")).toBeHidden();
  const debuggerSession = await page.context().newCDPSession(page);
  await debuggerSession.send("Debugger.enable");
  const snapshots: unknown[] = [];
  const lineNumber = bundle.split("\n").findIndex(line => line.includes("const starting ="));
  expect(lineNumber).toBeGreaterThan(-1);
  await debuggerSession.send("Debugger.setBreakpointByUrl", { lineNumber, url: "lanflow-startup-fixture.js" });
  debuggerSession.on("Debugger.paused", async event => {
    const snapshot = await debuggerSession.send("Debugger.evaluateOnCallFrame", {
      callFrameId: event.callFrames[0].callFrameId,
      expression: "JSON.stringify({appReady,isLoading,isAuthenticated})", returnByValue: true,
    });
    snapshots.push(snapshot.result.value);
    await debuggerSession.send("Debugger.resume");
  });
  try {
    await page.evaluate(transition);
    await expect(page.getByRole("status")).toBeVisible({ timeout: 1000 });
    await page.evaluate("window.finishStartup()");
    await expect(page.getByRole("button", { name: "เริ่มใช้งาน" })).toBeVisible();
  } finally {
    await test.info().attach("readiness-debugger", { body: JSON.stringify(snapshots), contentType: "application/json" });
    await debuggerSession.detach();
  }
});

test("same-account auth reinitialization waits for the new bootstrap", async ({ page }) => {
  await page.evaluate("window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})");
  await page.waitForFunction("typeof window.finishStartup === 'function'");
  await page.evaluate("window.finishStartup()");
  await expect(page.locator(".startup-screen")).toBeHidden();
  await page.evaluate("window.setStartupAuth({isLoading:true})");
  await expect(page.getByRole("status")).toBeVisible();
  await page.evaluate("window.setStartupAuth({isLoading:false})");
  await expect(page.getByRole("status")).toBeVisible();
  await expect(page.locator("[inert]")).toHaveCount(1);
  await page.evaluate("window.finishStartup()");
  await expect(page.getByRole("button", { name: "เริ่มใช้งาน" })).toBeVisible();
});

for (const role of ["admin", "user"]) test(`${role} bootstrap failure reveals the error instead of a stuck startup`, async ({ page }) => {
  await page.evaluate(role => (window as unknown as { setStartupAuth: (patch: unknown) => void }).setStartupAuth({
    isLoading: false, isAuthenticated: true, mode: "online", profile: { id: "account-a", role, locationIds: [] },
  }), role);
  await page.waitForFunction("typeof window.failStartup === 'function'");
  await page.evaluate("window.failStartup()");
  await expect(page.getByRole("alert")).toContainText("โหลดข้อมูลเริ่มต้นไม่สำเร็จ");
  await expect(page.locator(".startup-screen")).toBeHidden();
});

test("business bootstrap distinguishes an upstream failure from a valid account without branches", async ({ page }) => {
  let requests = 0;
  await page.route("https://startup.test/api/lanflow", route => {
    requests += 1;
    if (requests === 1) return route.fulfill({ status: 503, json: { error: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" } });
    const profile = { id: "account-a", role: "admin", locationIds: [] };
    return route.fulfill({ json: { locations: requests === 2 ? [null] : [], profile } });
  });
  await page.evaluate("window.useRealBootstrap=true;window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})");
  await expect(page.getByRole("heading", { name: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toHaveCount(0);
  await page.getByRole("button", { name: "ลองใหม่" }).click();
  await expect.poll(() => requests).toBe(2);
  await expect(page.getByRole("heading", { name: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" })).toBeVisible();
  await page.getByRole("button", { name: "ลองใหม่" }).click();
  await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toBeVisible();
  expect(requests).toBe(3);
});

for (const role of ["admin", "user"]) test(`${role} startup leaves the loading screen when bootstrap stalls`, async ({ page }) => {
  await page.route("https://startup.test/api/lanflow", () => {});
  const requested = page.waitForRequest("https://startup.test/api/lanflow");
  await page.evaluate(role => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = duration => timeout(duration === 30_000 ? 150 : duration);
    // These globals are provided by the browser fixture.
    const fixture = window as unknown as { useRealBootstrap?: boolean; setStartupAuth: (patch: unknown) => void };
    fixture.useRealBootstrap = true;
    fixture.setStartupAuth({ isLoading: false, isAuthenticated: true, mode: "online", profile: { id: "account-a", role, locationIds: [] } });
  }, role);
  await requested;
  await expect(page.getByRole("heading", { name: /โหลด.*ไม่สำเร็จ/ })).toBeVisible({ timeout: 3000 });
  await expect(page.locator(".startup-screen")).toBeHidden();
});

test("account switch cancels the previous business bootstrap request", async ({ page }) => {
  let requests = 0;
  await page.route("https://startup.test/api/lanflow", route => {
    if (++requests === 1) return;
    return route.fulfill({ json: { locations: [], profile: { id: "account-b", role: "admin", locationIds: [] } } });
  });
  const requested = page.waitForRequest("https://startup.test/api/lanflow");
  await page.evaluate("window.useRealBootstrap=true;window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})");
  const pending = await requested;
  const cancelled = page.waitForEvent("requestfailed", { predicate: request => request === pending, timeout: 3000 })
    .then(request => request.failure()?.errorText ?? null, () => null);
  await page.evaluate("window.setStartupAuth({profile:{id:'account-b',role:'admin',locationIds:[]}})");
  await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toBeVisible();
  expect(await cancelled).toContain("ERR_ABORTED");
});

test("a business role change reloads startup data for the same account", async ({ page }) => {
  let reads = 0;
  let releaseSecond!: () => void;
  const secondResponse = new Promise<void>(resolve => { releaseSecond = resolve; });
  await page.route("https://startup.test/api/lanflow", async route => {
    const role = ++reads === 1 ? "admin" : "super_admin";
    if (role === "super_admin") await secondResponse;
    await route.fulfill({ json: { locations: [], profile: { id: "account-a", role, locationIds: [] } } });
  });
  await page.evaluate("window.useRealBootstrap=true;window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})");
  await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toBeVisible();
  await expect(page.locator(".startup-screen")).toBeHidden();
  await page.evaluate("window.setStartupAuth({profile:{id:'account-a',role:'super_admin',locationIds:[]}})");
  try {
    await expect.poll(() => reads, { timeout: 2000 }).toBe(2);
    await expect(page.getByRole("status")).toBeVisible();
    await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toHaveCount(0);
  } finally {
    releaseSecond();
  }
  await expect(page.locator(".startup-screen")).toBeHidden();
});

test("a failed business role refresh does not restore the previous role's cache", async ({ page }) => {
  await page.route("https://startup.test/api/lanflow", route => route.fulfill({ status: 503, json: { error: "ชั่วคราว" } }));
  await page.evaluate(`localStorage.setItem('lanflow_bootstrap_cache:account-a',JSON.stringify({
    locations:[{id:'branch-a',name:'Old branch',code:'A',active:true}],selectedLocationId:'branch-a',
    profile:{id:'account-a',role:'super_admin',primaryLocationId:'branch-a',locationIds:['branch-a']}
  }));
  window.useRealBootstrap=true;window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online',
    profile:{id:'account-a',role:'admin',locationIds:[]}})`);
  await expect(page.getByRole("heading", { name: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" })).toBeVisible({ timeout: 3000 });
  await expect(page.getByRole("button", { name: "ลองใหม่" })).toBeVisible();
});

test("changing branch access reloads business startup for the same account and role", async ({ page }) => {
  let reads = 0;
  await page.route("https://startup.test/api/lanflow", route => route.fulfill({
    json: { locations: [], profile: { id: "account-a", role: "admin", locationIds: ++reads === 1 ? [] : ["branch-b"] } },
  }));
  await page.evaluate("window.useRealBootstrap=true;window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})");
  await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toBeVisible();
  await page.evaluate("window.setStartupAuth({profile:{id:'account-a',role:'admin',locationIds:['branch-b']}})");
  await expect.poll(() => reads, { timeout: 2000 }).toBe(2);
  await expect(page.locator(".startup-screen")).toBeHidden();
});

test("a bootstrap failure cannot restore a removed branch from a same-role cache", async ({ page }) => {
  await page.route("https://startup.test/api/lanflow", route => route.fulfill({ status: 503, json: { error: "ชั่วคราว" } }));
  await page.evaluate(`localStorage.setItem('lanflow_bootstrap_cache:account-a',JSON.stringify({
    locations:[{id:'branch-a',name:'Old branch',code:'A',active:true}],selectedLocationId:'branch-a',
    profile:{id:'account-a',role:'admin',primaryLocationId:'branch-a',locationIds:['branch-a']}
  }));
  window.useRealBootstrap=true;window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online',
    profile:{id:'account-a',role:'admin',locationIds:[]}})`);
  await expect(page.getByRole("heading", { name: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" })).toBeVisible({ timeout: 3000 });
});

test("a role changed between auth and bootstrap is reconciled before opening the correct shell", async ({ page }) => {
  let reads = 0;
  await page.route("https://startup.test/api/lanflow", route => {
    reads += 1;
    return route.fulfill({ json: { locations: [], profile: { id: "account-a", role: "user", locationIds: [] } } });
  });
  await page.evaluate(`window.useRealBootstrap=true;
    window.refreshStartupProfile=()=>{window.setStartupAuth({profile:{id:'account-a',role:'user',locationIds:[]}});return true};
    window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online'})`);
  await expect(page.getByRole("heading", { name: "เวลาและเงินเดือน" })).toBeVisible({ timeout: 3000 });
  expect(reads).toBe(2);
});

test("a promotion during startup opens the business shell without reloading the document", async ({ page }) => {
  let reads = 0;
  await page.route("https://startup.test/api/lanflow", route => {
    reads += 1;
    return route.fulfill({ json: { locations: [], profile: { id: "account-a", role: "admin", locationIds: [] } } });
  });
  await page.evaluate(`window.useRealBootstrap=true;
    window.refreshStartupProfile=()=>{window.setStartupAuth({profile:{id:'account-a',role:'admin',locationIds:[]}});return true};
    window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online',profile:{id:'account-a',role:'user',locationIds:[]}})`);
  await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toBeVisible({ timeout: 3000 });
  expect(reads).toBe(2);
});

test("a scope mismatch prevents restoring the old cache on a later failed retry", async ({ page }) => {
  let reads = 0;
  let finishRecovery!: () => void;
  const recovery = new Promise<void>(resolve => { finishRecovery = resolve; });
  await page.route("https://startup.test/api/lanflow", async route => {
    const attempt = ++reads;
    if (attempt === 2) return route.fulfill({ status: 503, json: { error: "ชั่วคราว" } });
    if (attempt === 3) await recovery;
    return route.fulfill({ json: {
      locations: [], profile: { id: "account-a", role: "admin", locationIds: [attempt === 1 ? "branch-b" : "branch-a"] },
    } });
  });
  await page.evaluate(`const profile={id:'account-a',role:'admin',locationIds:['branch-a']};
    localStorage.setItem('lanflow_bootstrap_cache:account-a',JSON.stringify({
      locations:[{id:'branch-a',name:'Old branch',code:'A',active:true}],selectedLocationId:'branch-a',profile
    }));
    window.useRealBootstrap=true;window.refreshStartupProfile=()=>true;
    window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online',profile})`);
  await expect(page.getByRole("heading", { name: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" })).toBeVisible({ timeout: 3000 });
  await page.getByRole("button", { name: "ลองใหม่" }).click();
  await expect.poll(() => reads).toBe(2);
  await expect(page.getByRole("heading", { name: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" })).toBeVisible({ timeout: 3000 });
  await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toHaveCount(0);
  try {
    await page.getByRole("button", { name: "ลองใหม่" }).click();
    await expect.poll(() => reads).toBe(3);
  } finally {
    finishRecovery();
  }
  await expect(page.getByRole("heading", { name: "ไม่มีสิทธิ์เข้าถึงสาขา" })).toBeVisible();
});

test("an explicit authorization denial does not restore a previously valid bootstrap cache", async ({ page }) => {
  await page.route("https://startup.test/api/lanflow", route => route.fulfill({
    status: 403, json: { error: "ไม่มีสิทธิ์เข้าถึง", errorCode: "FORBIDDEN" },
  }));
  await page.evaluate(`const profile={id:'account-a',role:'admin',locationIds:['branch-a']};
    localStorage.setItem('lanflow_bootstrap_cache:account-a',JSON.stringify({
      locations:[{id:'branch-a',name:'Old branch',code:'A',active:true}],selectedLocationId:'branch-a',profile
    }));
    localStorage.setItem('lanflow:last-location:account-a','branch-a');
    window.useRealBootstrap=true;window.setStartupAuth({isLoading:false,isAuthenticated:true,mode:'online',profile})`);
  await expect(page.getByRole("heading", { name: "โหลดข้อมูลเริ่มต้นไม่สำเร็จ" })).toBeVisible({ timeout: 3000 });
  expect(await page.evaluate(() => localStorage.getItem("lanflow_bootstrap_cache:account-a"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("lanflow:last-location:account-a"))).toBe("branch-a");
});

for (const cancel of [false, true]) test(`browser approval leaves a pending tab lock on ${cancel ? "caller cancellation" : "timeout"}`, async ({ page }) => {
  let requests = 0;
  await page.route("https://startup.test/api/auth/browser", route => {
    requests += 1;
    return route.fulfill({ json: { ok: true } });
  });
  const outcome = await page.evaluate(async cancel => {
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    if (!cancel) AbortSignal.timeout = duration => originalTimeout(duration === 10_000 ? 100 : duration);
    const startApproval = (window as unknown as {
      startBrowserApproval: (action: "bootstrap", signal?: AbortSignal) => Promise<Response>;
    }).startBrowserApproval;
    let release!: () => void;
    let acquired!: () => void;
    const locked = new Promise<void>(resolve => { acquired = resolve; });
    const hold = navigator.locks.request("lanflow-browser-cookie", async () => {
      acquired();
      await new Promise<void>(resolve => { release = resolve; });
    });
    await locked;
    const controller = new AbortController();
    const approval = startApproval("bootstrap", controller.signal).then(() => "success", error => error.name as string);
    if (cancel) controller.abort();
    const outcome = await Promise.race([approval, new Promise<string>(resolve => setTimeout(() => resolve("still waiting"), 1000))]);
    release();
    await hold;
    await approval;
    return outcome;
  }, cancel);
  expect(outcome).toBe(cancel ? "AbortError" : "TimeoutError");
  expect(requests).toBe(0);
  const response = await page.evaluate("window.startBrowserApproval('bootstrap').then(response=>response.status)");
  expect(response).toBe(200);
  expect(requests).toBe(1);
});
