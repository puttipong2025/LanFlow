import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";

const id = "ed300000-0000-4000-8000-000000000002", branch = "ed100000-0000-4000-8000-000000000001";
const requestId = "ed400000-0000-4000-8000-000000000001";
let bundle: string, css: string;
test.beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-rex-payment-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const mocks = join(directory, "mocks.ts");
  writeFileSync(mocks, `export const authFetch=fetch;
    export const assertApiResponse=async r=>{if(!r.ok)throw new Error((await r.json()).error)};
    export const invalidateMoneyFlowLocation=async()=>{};
    export const invalidateBranchTransferDeletionViews=async()=>{};
    export const createSupabaseBrowserClient=()=>({from:()=>{const q={select:()=>q,eq:()=>q,or:()=>q,order:()=>q,limit:()=>fetch('/fixture-approvals').then(async r=>({data:await r.json(),error:null}))};return q;}});`);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `
    import {createRoot} from 'react-dom/client';import {useState} from 'react';
    import {QueryClient,QueryClientProvider,useQueryClient} from '@tanstack/react-query';
    import {RubberExportTable} from '@/components/rubber-exports/RubberExportTable';
    import {RubberExportDetailModal} from '@/components/rubber-exports/RubberExportDetailModal';
    import {RubberExportPaymentQueue} from '@/components/income-expense/RubberExportPaymentQueue';
    import {RubberExportPaymentApprovals} from '@/components/income-expense/RubberExportPaymentApprovals';
    import {AlertDialog} from '@/components/shared/AlertDialog';
    import {appSwal,swalButtonClasses} from '@/lib/swal';
    import {useOnlineStatus} from '@/hooks/useOnlineStatus';
    const noop=()=>{};
    function App(){const zero=location.search.includes('zero');const [verified,setVerified]=useState(false),[open,setOpen]=useState(false),[selected,setSelected]=useState(null),[preview,setPreview]=useState(null);const client=useQueryClient();const online=useOnlineStatus();
      if(location.search.includes('approvals'))return <main><RubberExportPaymentApprovals locationId="${branch}"/></main>;
      if(location.search.includes('colors'))return <main><button onClick={()=>setPreview('normal')}>เปิดยืนยันทั่วไป</button><button onClick={()=>setPreview('delete')}>เปิดยืนยันลบ</button>
        <button onClick={()=>void appSwal.fire({title:'ตรวจ SweetAlert',showCancelButton:true,confirmButtonText:'ยืนยัน',cancelButtonText:'ยกเลิก',customClass:{...swalButtonClasses,htmlContainer:'text-pretty'}})}>เปิด SweetAlert ทั่วไป</button>
        <button onClick={()=>void appSwal.fire({title:'ตรวจ SweetAlert ลบ',showCancelButton:true,confirmButtonText:'ยืนยันลบ',cancelButtonText:'ยกเลิก',customClass:{...swalButtonClasses,confirmButton:'bg-leaf text-white px-4 py-2 rounded-md font-bold mx-2'}})}>เปิด SweetAlert ลบ</button>
        <AlertDialog open={preview!==null} title="ตรวจสีปุ่ม" description="ตรวจสีจริงจาก shared dialog" confirmLabel="ยืนยัน" confirmClassName={preview==='normal'?'bg-commit hover:bg-commit/90':undefined} onCancel={()=>setPreview(null)} onConfirm={()=>setPreview(null)}/></main>;
      const row={id:'${id}',exportNo:'REX-PAY-UI',locationId:'${branch}',locationName:'สาขาทดสอบ',status:verified?'verified':'draft',
        originalWeightTotal:100,currentWeight:90,weightLossPercent:10,paidTotal:1000,rubberValueTotal:1000,averagePrice:10,
        workRate:zero?0:0.5,otherOperatingCost:zero?0:0.25,workTotal:zero?0:50.25,createdByName:'ผู้ทดสอบ',createdAt:'2026-12-01T12:00:00Z',
        expenseDestination:verified?'branch':null,itemCount:0,averageAgeHours:0,oldestAgeHours:0,ageCalculatedAt:null,estimatedAgeItemCount:0,
        payment:verified?{contract_version:1,payment_status:zero?'none':'pending',revision:1,paid_at:null,paid_by_name:null}:null};
      return <main className="mx-auto max-w-6xl space-y-4 p-3"><RubberExportTable rows={[row]} loading={false} page={1} pageSize={10} totalCount={1} canVerify canDelete online shareBusy={false}
        onPageChange={noop} onOpen={()=>setOpen(true)} onEdit={noop} onSale={noop} onRevert={noop} onShare={noop} onDelete={noop}/>
        <RubberExportPaymentQueue ownerUserId="fixture" locationId="${branch}" online={online} selectedId={selected} onSelect={setSelected}/>
        {verified&&<button onClick={()=>setSelected('${id}')}>ดูสถานะจ่าย</button>}
        {open&&<RubberExportDetailModal details={{...row,items:[]}} canVerify shareBusy={false} sharing={false} onSave={async()=>{}} onShare={noop} onClose={()=>setOpen(false)}
          onVerify={async(destination,values)=>{const r=await fetch('/api/lanflow/rubber-exports/${id}/verify',{method:'POST',body:JSON.stringify({...values,expenseDestination:destination,clientContractVersion:1})});if(!r.ok)throw new Error('บันทึกไม่สำเร็จ');setVerified(true);setOpen(false);await client.invalidateQueries({queryKey:['rubberExportPayments']});}}/>}
      </main>}
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><App/></QueryClientProvider>);
  `);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false, entry, output: { path: directory, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: { "@/lib/auth-fetch": mocks, "@/lib/supabase/client": mocks, "@/lib/money-flow/invalidation": mocks, "@": resolve("src") } },
      module: { rules: [{ test: /\.tsx?$/, use: loader }] },
    });
    if (!compiler) return reject(new Error("Compiler unavailable"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors() ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  bundle = readFileSync(join(directory, "bundle.js"), "utf8");
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css", "--content", "src/components/**/*.{ts,tsx}"], { encoding: "utf8" });
});
async function open(page: Page, zero = false) {
  let verified = false, state = "pending", revision = 1, cancelPending = false;
  const writes: string[] = [];
  await page.route("http://fixture.local/**", async route => {
    const url = new URL(route.request().url()), method = route.request().method();
    if (url.pathname === "/fixture-approvals") return route.fulfill({ json: [{ id: requestId, export_id: id, location_id: branch,
      export_no: "REX-PAY-UI", amount: 50.25, payment_revision: 2, requested_by_name: "ผู้จ่าย", created_at: "2026-12-01T13:00:00Z" }] });
    if (url.pathname.endsWith("/verify")) { verified = true; writes.push("verify"); return route.fulfill({ json: { id, status: "verified" } }); }
    if (url.pathname.startsWith("/api/lanflow/rubber-export-payments")) {
      if (method === "POST") {
        const { operation } = route.request().postDataJSON(); writes.push(operation);
        if (operation === "pay") { state = "paid"; revision++; }
        if (operation === "cancel") cancelPending = true;
        if (operation === "approved") { state = "pending"; revision++; cancelPending = false; }
        return route.fulfill({ json: operation === "approved" ? { id: requestId, status: "approved" }
          : { id, status: operation === "cancel" ? "pending_approval" : "paid", revision, requestId } });
      }
      if (url.pathname.endsWith(`/${id}`)) return route.fulfill({ json: { id, locationId: branch, locationName: "สาขาทดสอบ", exportNo: "REX-PAY-UI",
        workRate: 0.5, otherOperatingCost: 0.25, workTotal: 50.25, items: [], paymentStatus: state, revision,
        paidAt: state === "paid" ? "2026-12-01T13:00:00Z" : null, paidByName: state === "paid" ? "ผู้จ่าย" : null, cancelRequestId: cancelPending ? requestId : null, reportLockNo: null } });
      return route.fulfill({ json: { rows: verified && !zero && state === "pending" ? [{ export_id: id, location_id: branch, export_no: "REX-PAY-UI", work_total: 50.25, revision, pending_at: "2026-12-01T12:00:00Z" }] : [],
        total: verified && !zero && state === "pending" ? 1 : 0, canApprove: true, requests: cancelPending ? [{ id: requestId, export_id: id, location_id: branch, export_no: "REX-PAY-UI", amount: 50.25, payment_revision: revision, requested_by_name: "ผู้จ่าย", created_at: "2026-12-01T13:00:00Z" }] : [] } });
    }
    await route.fulfill({ contentType: "text/html; charset=utf-8", body: `<html lang="th"><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script>${bundle.replaceAll("</script>", "<\\/script>")}</script></body></html>` });
  });
  await page.goto(`http://fixture.local/${zero ? "?zero" : ""}`);
  return writes;
}
test("zero payment requires confirmation and cancel makes no write", async ({ page }) => {
  const writes = await open(page, true);
  await page.getByRole("button", { name: "ตรวจสอบรายการ", exact: true }).click();
  await page.getByRole("button", { name: "ยืนยันข้อมูล", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "ยืนยันข้อมูล REX — ไม่มียอดจ่าย" });
  await expect(dialog).toContainText("ไม่หักยอดเงินสาขา");
  await expect(dialog.getByRole("button")).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "ยืนยัน", exact: true })).toHaveCSS("background-color", "rgb(61, 115, 163)");
  await expect(dialog.getByRole("button", { name: "ยกเลิก", exact: true })).toBeFocused();
  await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click(); expect(writes).toEqual([]);
  await expect(page.getByRole("button", { name: "ยืนยันข้อมูล", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "ยืนยันข้อมูล", exact: true }).click();
  await dialog.getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await expect(page.getByText("ไม่มียอดจ่าย", { exact: true })).toBeVisible();
  expect(writes).toEqual(["verify"]);
  const headers = await page.locator("thead th").allTextContents(); expect(headers.slice(0, 3)).toEqual(["จัดการ", "วิธีจ่าย", "เลขที่/วันที่"]);
});
for (const width of [375, 1280]) test(`full payment and approved cancellation cycle at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 950 });
  const writes = await open(page);
  await page.getByRole("button", { name: "ตรวจสอบรายการ", exact: true }).click();
  await page.getByRole("button", { name: "ยืนยันข้อมูล", exact: true }).click();
  const destination = page.getByRole("alertdialog", { name: "ยืนยันปลายทางค่าใช้จ่าย" });
  await expect(destination.getByRole("button", { name: "จ่ายนอกระบบ", exact: true })).toHaveCount(0);
  await destination.getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await page.getByRole("button", { name: "ดูรายละเอียด REX", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "รายละเอียดค่าทำงาน REX" });
  await expect(detail).toContainText("฿50.25");
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(page.getByRole("button", { name: "ดูรายละเอียด REX", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "ดูรายละเอียด REX", exact: true }).click();
  await detail.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
  const paymentConfirmation = page.getByRole("alertdialog", { name: "ยืนยันรายการ" });
  await paymentConfirmation.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await expect(detail.getByRole("button", { name: "ยืนยันจ่าย", exact: true })).toBeFocused();
  await detail.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
  await page.getByRole("alertdialog", { name: "ยืนยันรายการ" }).getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await page.getByRole("button", { name: "ดูสถานะจ่าย" }).click();
  await expect(detail).toContainText("ยืนยันจ่ายแล้ว");
  await detail.getByRole("button", { name: "ยกเลิกการจ่าย", exact: true }).click();
  await page.getByRole("alertdialog", { name: "ยืนยันรายการ" }).getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await page.getByRole("button", { name: "อนุมัติ", exact: true }).click();
  await page.getByRole("alertdialog", { name: "ยืนยันรายการ" }).getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await page.getByRole("button", { name: "ดูรายละเอียด REX", exact: true }).click();
  await expect(detail.getByRole("button", { name: "ยืนยันจ่าย", exact: true })).toBeEnabled();
  await page.screenshot({ path: info.outputPath(`rex-payment-${width}.png`), fullPage: true });
  expect(writes).toEqual(["verify", "pay", "cancel", "approved"]);
});

test("shared confirmation uses commit and preserves deletion color including hover", async ({ page }) => {
  await open(page);
  await page.goto("http://fixture.local/?colors");
  const dialog = page.getByRole("alertdialog", { name: "ตรวจสีปุ่ม" });
  await page.getByRole("button", { name: "เปิดยืนยันทั่วไป" }).click();
  const confirm = dialog.getByRole("button", { name: "ยืนยัน", exact: true });
  const cancel = dialog.getByRole("button", { name: "ยกเลิก", exact: true });
  await expect(confirm).toHaveCSS("background-color", "rgb(61, 115, 163)");
  await expect(cancel).toHaveCSS("background-color", "rgba(88, 106, 124, 0.9)");
  await cancel.click();
  await page.getByRole("button", { name: "เปิดยืนยันลบ" }).click();
  await expect(confirm).toHaveCSS("background-color", "rgb(169, 79, 69)");
  await confirm.hover();
  await expect(confirm).toHaveCSS("background-color", "rgb(169, 79, 69)");
});

test("SweetAlert custom content keeps confirmation and cancellation colors", async ({ page }) => {
  await open(page);
  await page.goto("http://fixture.local/?colors");
  await page.getByRole("button", { name: "เปิด SweetAlert ทั่วไป", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "ตรวจ SweetAlert", exact: true });
  await expect(dialog.getByRole("button", { name: "ยืนยัน", exact: true })).toHaveCSS("background-color", "rgb(61, 115, 163)");
  await expect(dialog.getByRole("button", { name: "ยกเลิก", exact: true })).toHaveCSS("background-color", "rgba(88, 106, 124, 0.9)");
  await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await page.getByRole("button", { name: "เปิด SweetAlert ลบ", exact: true }).click();
  const deletion = page.getByRole("dialog", { name: "ตรวจ SweetAlert ลบ", exact: true });
  const confirm = deletion.getByRole("button", { name: "ยืนยันลบ", exact: true });
  await expect(confirm).toHaveCSS("background-color", "rgb(47, 125, 92)");
  await confirm.hover();
  await expect(confirm).toHaveCSS("background-color", "rgb(47, 125, 92)");
  await expect(deletion.getByRole("button", { name: "ยกเลิก", exact: true })).toHaveCSS("background-color", "rgba(88, 106, 124, 0.9)");
});

test("a shrinking pending queue can return to the first page after its last row is paid", async ({ page }) => {
  await open(page);
  let total = 21;
  await page.route(/\/api\/lanflow\/rubber-export-payments\?/, route => {
    const currentPage = Number(new URL(route.request().url()).searchParams.get("page"));
    const rows = Array.from({ length: Math.max(0, Math.min(20, total - (currentPage - 1) * 20)) }, (_, index) => ({
      export_id: currentPage === 2 ? id : `ed300000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
      location_id: branch, export_no: currentPage === 2 ? "REX-PAY-UI" : `REX-QUEUE-${index + 1}`,
      work_total: 50.25, revision: 1, pending_at: "2026-12-01T12:00:00Z",
    }));
    return route.fulfill({ json: { rows, total, requests: [], canApprove: false } });
  });
  await page.route(`http://fixture.local/api/lanflow/rubber-export-payments/${id}`, async route => {
    if (route.request().method() === "POST") total = 20;
    await route.fallback();
  });
  await page.reload();
  await page.getByRole("region", { name: "ค่าทำงาน REX รอยืนยันจ่าย" }).getByRole("button", { name: "ถัดไป", exact: true }).click();
  await expect(page.getByText("หน้า 2 / 2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "ดูรายละเอียด REX", exact: true }).click();
  await page.getByRole("dialog", { name: "รายละเอียดค่าทำงาน REX" }).getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
  await page.getByRole("alertdialog", { name: "ยืนยันรายการ" }).getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await page.getByRole("button", { name: "กลับหน้าแรก", exact: true }).click();
  await expect(page.getByRole("button", { name: "ดูรายละเอียด REX", exact: true })).toHaveCount(20);
});

test("an open central approval confirmation becomes disabled when the device goes offline", async ({ page }) => {
  const writes = await open(page);
  await page.goto("http://fixture.local/?approvals");
  await page.getByRole("button", { name: "อนุมัติ", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "ยืนยันพิจารณาคำขอ" });
  await page.context().setOffline(true);
  await expect(dialog.getByRole("button", { name: "ยืนยัน", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  expect(writes).toEqual([]);
});

test("an open payment confirmation can be cancelled offline without scheduling a payment", async ({ page }) => {
  const writes = await open(page);
  await page.getByRole("button", { name: "ตรวจสอบรายการ", exact: true }).click();
  await page.getByRole("button", { name: "ยืนยันข้อมูล", exact: true }).click();
  await page.getByRole("alertdialog", { name: "ยืนยันปลายทางค่าใช้จ่าย" }).getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await page.getByRole("button", { name: "ดูรายละเอียด REX", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "รายละเอียดค่าทำงาน REX" });
  await detail.getByRole("button", { name: "ยืนยันจ่าย", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "ยืนยันรายการ" });
  await page.context().setOffline(true);
  await expect(dialog.getByRole("button", { name: "ยืนยัน", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "ยกเลิก", exact: true }).click();
  await detail.getByRole("button", { name: "ปิด", exact: true }).click();
  await page.context().setOffline(false);
  await expect(page.getByRole("button", { name: "ดูรายละเอียด REX", exact: true })).toBeEnabled();
  expect(writes).toEqual(["verify"]);
});
