import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";

let bundle: string;
const chunks = new Map<string, string>();
test.beforeAll(async () => {
  test.setTimeout(90_000);
  const dir = mkdtempSync(join(tmpdir(), "lanflow-phone-ui-"));
  const loader = join(dir, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const provider = join(dir, "provider.ts");
  writeFileSync(provider, `import {useAuth} from '@/hooks/use-auth';export const useAuthContext=useAuth;`);
  const authFetch = join(dir, "auth-fetch.ts");
  writeFileSync(authFetch, `export const authFetch=(url,init)=>fetch(url,init);`);
  const bootstrap = join(dir, "bootstrap.ts");
  writeFileSync(bootstrap, `export const bootstrapBrowserApproval=async()=>({});`);
  const client = join(dir, "client.ts");
  writeFileSync(client, `export const createSupabaseBrowserClient=()=>({auth:{signInWithPassword:async body=>(await fetch('/test-auth',{method:'POST',body:JSON.stringify(body)})).json(),signOut:async()=>{},onAuthStateChange:()=>({data:{subscription:{unsubscribe:()=>{}}}})}});`);
  const approvals = join(dir, "approvals.ts");
  writeFileSync(approvals, `export const BROWSER_APPROVAL_QUERY_KEY='browserApprovals';export const useBrowserApprovals=()=>({users:[],total:0,loading:false,refresh:async()=>{}});`);
  const entry = join(dir, "entry.tsx");
  writeFileSync(entry, `import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import LoginPage from '@/app/login/page';import {AdminContent} from '@/components/admin/AdminContent';import {AccountSecurityControls} from '@/components/admin/AccountSecurityControls';
    const profile={id:'a1380000-0000-4000-8000-000000000001',phone:'0812345678',name:'Phone fixture',role:'super_admin',locationIds:[],isActive:true};
    const user={...profile,id:'a1380000-0000-4000-8000-000000000002',role:'user',phone:location.pathname==='/edit-lao'?'+8562023123456':location.pathname==='/edit-thai-local'?'0302123456':'0812345678'};
    const props={locations:[],users:[],loading:false,updatingUserId:null,profile,confirmationMinutes:15,rubberWeightAlertConfig:{},canManageSystem:true,canManagePermissions:true,
      onCreateUser:async body=>{await fetch('/test-create',{method:'POST',body:JSON.stringify(body)});return false},onCreateLocation:async()=>false};
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}>{location.pathname==='/login'?<LoginPage/>:location.pathname.startsWith('/edit')?<AccountSecurityControls user={user} actorId={profile.id}/>:<AdminContent {...props}/>}</QueryClientProvider>);`);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry, output: { path: dir, filename: "bundle.js", publicPath: "https://phone-auth.test/assets/" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: {
        "@/components/AuthProvider": provider, "@/lib/auth-fetch": authFetch, "@/lib/browser-bootstrap": bootstrap,
        "@/lib/supabase/client": client, "@/hooks/useBrowserApprovals": approvals, "@": resolve("src"),
      } }, module: { rules: [{ test: /\.tsx?$/, use: loader }] } });
    if (!compiler) return reject(new Error("No browser compiler"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(dir, "bundle.js"), "utf8");
  for (const name of readdirSync(dir).filter(name => name.endsWith(".js"))) {
    chunks.set(`/assets/${name}`, readFileSync(join(dir, name), "utf8"));
  }
});

test.beforeEach(async ({ page }) => {
  await page.route("https://phone-auth.test/**", route => {
    const chunk = chunks.get(new URL(route.request().url()).pathname);
    if (chunk) return route.fulfill({ contentType: "text/javascript", body: chunk });
    if (route.request().url().endsWith("/api/auth/me")) return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
    if (route.request().method() === "POST") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ error: { message: "Invalid login" } }) });
    if (route.request().method() === "PATCH") return route.fulfill({ contentType: "application/json", body: JSON.stringify({ success: true, phone: "+8562023123456" }) });
    return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>' });
  });
});

for (const [country, input, phone] of [["TH", "0812345678", "+66812345678"], ["LA", "02023123456", "+8562023123456"]]) {
  test(`login UI sends the correct international identity for ${country}`, async ({ page }) => {
    await page.goto("https://phone-auth.test/login"); await page.addScriptTag({ content: bundle });
    await page.getByLabel("ประเทศของเบอร์โทร").selectOption(country);
    await page.getByLabel("เบอร์โทรศัพท์", { exact: true }).fill(input);
    await page.getByLabel("รหัสผ่าน", { exact: true }).fill("password123");
    const request = page.waitForRequest(request => request.url().endsWith("/test-auth") && request.method() === "POST");
    await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
    expect((await request).postDataJSON()).toEqual({ phone, password: "password123" });
    await expect(page.getByText("เบอร์โทรหรือรหัสผ่านไม่ถูกต้อง")).toBeVisible();
  });
}

test("employee creation accepts an eleven-digit Lao local phone and preserves its country", async ({ page }) => {
  await page.goto("https://phone-auth.test/create"); await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เพิ่มพนักงาน" }).click();
  const dialog = page.getByRole("dialog", { name: "เพิ่มพนักงาน" });
  await dialog.getByLabel("ชื่อ", { exact: true }).fill("พนักงานลาว");
  await dialog.getByLabel("ประเทศของเบอร์โทร").selectOption("LA");
  await dialog.getByLabel("เบอร์โทร", { exact: true }).fill("02023123456");
  await dialog.getByLabel("รหัสผ่าน", { exact: true }).fill("password123");
  const request = page.waitForRequest(request => request.url().endsWith("/test-create"));
  await dialog.getByRole("button", { name: "สร้างพนักงาน" }).click();
  expect((await request).postDataJSON().phone).toBe("+8562023123456");
});

test("phone change accepts Lao local input and retains the country in its result", async ({ page }) => {
  await page.goto("https://phone-auth.test/edit"); await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เปลี่ยนเบอร์โทร", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "เปลี่ยนเบอร์โทร" });
  await dialog.getByLabel("ประเทศของเบอร์โทร").selectOption("LA");
  await dialog.getByLabel("เบอร์โทรใหม่").fill("02023123456");
  const request = page.waitForRequest(request => request.method() === "PATCH");
  await dialog.getByRole("button", { name: "ยืนยันเปลี่ยนเบอร์" }).click();
  expect((await request).postDataJSON().phone).toBe("+8562023123456");
  await expect(page.getByText("+8562023123456", { exact: true })).toBeVisible();
});

test("editing an existing Lao account selects Laos automatically", async ({ page }) => {
  await page.goto("https://phone-auth.test/edit-lao"); await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เปลี่ยนเบอร์โทร", exact: true }).click();
  await expect(page.getByLabel("ประเทศของเบอร์โทร")).toHaveValue("LA");
});

test("editing an ambiguous legacy Thai profile preserves its country selection", async ({ page }) => {
  await page.goto("https://phone-auth.test/edit-thai-local"); await page.addScriptTag({ content: bundle });
  await page.getByRole("button", { name: "เปลี่ยนเบอร์โทร", exact: true }).click();
  await expect(page.getByLabel("ประเทศของเบอร์โทร")).toHaveValue("TH");
  await expect(page.getByLabel("เบอร์โทรใหม่")).toHaveValue("0302123456");
});
