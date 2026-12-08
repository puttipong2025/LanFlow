// Disposable UI fixture using the actual components, styles and query hooks.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

const root = process.cwd();
const fixture = path.join(os.tmpdir(), "lanflow-master-data-ui-harness");
fs.mkdirSync(path.join(fixture, "app"), { recursive: true });
for (const name of ["node_modules", "src", "public"]) {
  if (!fs.existsSync(path.join(fixture, name))) fs.symlinkSync(path.join(root, name), path.join(fixture, name), "junction");
}
const apiPath = path.join(fixture, "app/api");
if (fs.existsSync(apiPath) && fs.lstatSync(apiPath).isSymbolicLink()) fs.unlinkSync(apiPath);
const apiDirectory = "app/api/lanflow/admin/users/[id]/master-data-access";
fs.mkdirSync(path.join(fixture, apiDirectory), { recursive: true });
fs.copyFileSync(path.join(root, "src", apiDirectory, "route.ts"), path.join(fixture, apiDirectory, "route.ts"));
fs.writeFileSync(path.join(fixture, "package.json"), '{"private":true}');
fs.writeFileSync(path.join(fixture, "next.config.mjs"), `export default {outputFileTracingRoot:${JSON.stringify(root)}};`);
fs.writeFileSync(path.join(fixture, "tsconfig.json"), JSON.stringify({ compilerOptions: {
  target: "ES2017", lib: ["dom", "esnext"], skipLibCheck: true, strict: true, noEmit: true, esModuleInterop: true,
  module: "esnext", moduleResolution: "bundler", jsx: "preserve", baseUrl: ".", paths: { "@/*": ["./src/*"] },
}, include: ["app/**/*.tsx"] }));
for (const file of ["postcss.config.js", "tailwind.config.ts"]) fs.copyFileSync(path.join(root, file), path.join(fixture, file));
fs.writeFileSync(path.join(fixture, "app/layout.tsx"), `import ${JSON.stringify(path.join(root, "src/app/globals.css").replaceAll("\\", "/"))}; export default function Layout({children}:{children:React.ReactNode}){return <html lang="th"><body>{children}</body></html>}`);
fs.writeFileSync(path.join(fixture, "app/page.tsx"), `"use client";
import {useState} from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {CustomersModule} from "@/components/CustomersModule";
import {TransportModule} from "@/components/TransportModule";
import {PermissionStateControls} from "@/components/admin/PermissionStateControls";
import type {Profile} from "@/types";
const locationId="8d080000-0000-4000-8000-000000000011";
export default function Page(){const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{retry:false}}}));
const [mode,setMode]=useState("manager");const [module,setModule]=useState("customer");
const profile:Profile={id:"8d080000-0000-4000-8000-000000000001",name:"Fixture",phone:"0898800001",role:"admin",isActive:true,locationIds:[locationId],canAccessSystemManager:mode==="manager",canManageMasterData:mode==="delegated"};
const noop=()=>{};
return <QueryClientProvider client={client}><main className="p-4"><label>บทบาททดสอบ<select aria-label="บทบาททดสอบ" value={mode} onChange={e=>setMode(e.target.value)}><option value="manager">System Manager</option><option value="delegated">Admin เปิดสิทธิ์</option><option value="readonly">Admin ดูอย่างเดียว</option></select></label>
<button onClick={()=>setModule(module==="customer"?"transport":"customer")}>สลับหน้า</button>
{module==="customer"?<CustomersModule key={mode+module} profile={profile} locations={[{id:locationId,name:"สาขาทดสอบ"}]} locationId={locationId} online/>:<TransportModule key={mode+module} profile={profile} locationId={locationId} online/>}
<section aria-label="สิทธิ์และสถานะ"><h2>สิทธิ์และสถานะ</h2><PermissionStateControls user={{...profile,canAccessSystemManager:false}} updating={false} canManageSystem canManagePermissions onToggleRole={noop} onToggleStatus={noop} onToggleSystemManager={noop} onToggleMoneyTransfer={noop} onToggleTimePayroll={noop} onToggleRubberExports={noop} onToggleRubberApprovals={noop} onToggleMasterData={()=>setMode(mode==="delegated"?"readonly":"delegated")}/></section></main></QueryClientProvider>}
`);
const child = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "dev", fixture, "-p", "3023"], {
  stdio: "inherit", windowsHide: true,
  env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55991", NEXT_PUBLIC_SUPABASE_ANON_KEY: "master-fixture" },
});
process.on("SIGTERM", () => child.kill());
process.on("SIGINT", () => child.kill());
child.on("exit", code => process.exit(code ?? 1));
