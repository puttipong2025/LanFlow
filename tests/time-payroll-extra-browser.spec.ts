import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let bundle: string;
test.beforeAll(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "payroll-extra-ui-"));
  const root = process.cwd();
  fs.writeFileSync(path.join(directory, "loader.cjs"), `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=function(source){return ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText}`);
  fs.writeFileSync(path.join(directory, "stubs.ts"), `
    export {PaymentAllocationModal as LazyPaymentAllocationModal} from "@/components/time-tracking/PaymentAllocationModal";
    export const authFetch=async(url,request)=>{
      if(window.wageScenario==="employee"||url.includes("/time-tracking/user?")){
        if(request?.method==="POST"){
          const {action,payload}=JSON.parse(request.body);
          window.commands.push({url,action,payload});
          if(action==="REQUEST_WITHDRAWAL"||action==="ADMIN_REQUEST_WITHDRAWAL")return Response.json(window.withdrawalReceipt??null);
          if(action.endsWith("WITHDRAWAL_ADJUSTMENT"))return Response.json(window.adjustReceipt??null);
          if(window.failedDelete)return Response.json({error:"รายการเปลี่ยนแล้ว"},{status:409});
          if(window.emptyDelete)return Response.json(null);
          return Response.json({success:true,deleted:true,result:{status:"deleted",sourceType:"transaction",
            sourceId:window.wrongDelete?"2b310000-0000-4000-8000-000000000005":payload.transaction_id}});
        }
        const month=new URL(url,location.href).searchParams.get("month");
        window.initialMonth??=month;
        if(window.employeeStatus)return Response.json({error:"unavailable"},{status:window.employeeStatus});
        if(window.waitForMonth)await new Promise(resolve=>window.releaseMonth=resolve);
        if(window.missingEmployee)return Response.json(null);
        const grossPay=month===window.initialMonth?1234:5678;
        return Response.json({transactions:window.employeeRows??[],slips:[],adjustments:window.adjustmentRows??[],adjustmentSummaries:window.withdrawalSummaries??[],deductions:[],debts:[],
          wageInfo:{remainingBalance:grossPay,totalDebt:300,totalDays:1,grossPay},
          extras:{version:"a".repeat(32),balance:300,items:window.extraHistory??[]},
          attendance:{month,mode:"EXCEPTIONS",workdayEndTime:"16:00",eligibleThrough:month+"-01",revision:window.revision,
            periods:[{id:"2b310000-0000-4000-8000-000000000002",startOn:month+"-01",endOn:null}],exceptions:[],
            summary:{fullDays:1,halfDays:0,offDays:0,paidDays:1,grossPay}},...window.employeeReadPatch});
      }
      if(window.wageScenario==="audit"){
        if(request){
          const {action,payload}=JSON.parse(request.body);
          if(action!=="GET_AUDIT_LOGS"||payload.admin_user_id!==window.auditAdmin.id)throw Error("unexpected audit request");
          return Response.json({logs:window.auditRows});
        }
        if(window.managerStatus)return Response.json({error:"unavailable"},{status:window.managerStatus});
        const canViewAudit=!window.revoked;
        return Response.json({users:[],admins:canViewAudit?[window.auditAdmin]:[],permissions:{canViewAudit}});
      }
      if(window.wageScenario){
        const profileId="2b310000-0000-4000-8000-000000000001";
        if(!request){
          if(window.managerStatus)return Response.json({error:"unavailable"},{status:window.managerStatus});
          if(window.managerRead==="null")return Response.json(null);
          return Response.json({settings:{workdayEndTime:"16:00",pendingWorkdayEndTime:null,pendingEffectiveDate:null},
            permissions:{canEditGlobalConfig:!window.noConfig,canManage:!window.noManage,canDecide:!window.noDecision,canConfigure:true,canManageCompensation:!window.revoked},
            paymentLocations:window.managerBranches,
            users:[{id:profileId,name:"สมชาย",daily_wage:0,monthly_wage:window.wageSaved?12000:10000}],
            ...window.managerPatch});
        }
        const {action,payload}=JSON.parse(request.body);
        if(action==="UPDATE_TIME_PAYROLL_CONFIG"){
          window.commands.push({action,payload});
          return Response.json(window.configReceipt??null);
        }
        if(action==="LIST_PAYROLL_SLIPS")return Response.json({slips:window.payrollRows});
        if(action==="PREVIEW_PAYROLL_SLIP"){
          window.previewCalls=(window.previewCalls??0)+1;
          if(window.holdSlipPreview)await new Promise(resolve=>window.releaseSlipPreview=resolve);
          const netPay=window.previewNet;
          return Response.json({preview:{grossPay:netPay,deductions:0,netBeforeRounding:netPay,netPay}});
        }
        if(action==="CREATE_PAYROLL_SLIP"){
          window.commands.push({action,payload});
          return Response.json({success:true,slip:{id:"2b310000-0000-4000-8000-000000000003",profile_id:payload.user_id,
            status:"APPROVED",month:payload.month,net_pay:payload.expected_net_pay,
            payment:payload.payment?{contractVersion:1,channel:"outside_system",expenseLocationId:null,
              expectedSourceAmount:payload.expected_net_pay,transferAmount:0,branchPaidAmount:0}:null}});
        }
        if(action==="CHANGE_PAYMENT_ALLOCATION"){
          window.commands.push({action,payload});
          if(window.paymentError)return new Response("unavailable",{status:503});
          return Response.json(window.changeReceipt??null);
        }
        if(action==="ADMIN_REQUEST_WITHDRAWAL"){
          window.commands.push({action,payload});
          return Response.json(window.withdrawalReceipt??null);
        }
        if(action==="DECIDE_WITHDRAWAL_ADJUSTMENT"||action==="APPROVE_TRANSACTION"){
          window.commands.push({action,payload});
          return Response.json(window.decisionReceipt??null);
        }
        if(window.wageScenario==="unchanged")window.wageSaved=true;
        const totals={oldDeduction:0,newDeduction:0,delta:0,restoredAmount:0,additionalDeduction:0};
        const preview={profileId,oldMonthly:true,newMonthly:true,oldWage:window.wageSaved?12000:10000,newWage:12000,
          digest:"a".repeat(64),throughMonth:"2026-10",totals,months:[],noOp:!!window.wageSaved};
        if(action==="PREVIEW_WAGE_RECALCULATION"){
          if(window.waitPreview)await new Promise(resolve=>window.releasePreview=resolve);
          return Response.json({preview:{...preview,...window.wagePreviewPatch}});
        }
        window.commands.push(payload);
        if(window.wageScenario==="empty")return Response.json(null);
        window.wageSaved=true;
        if(window.wageScenario==="stale")return Response.json({code:"WAGE_PREVIEW_STALE"},{status:409});
        return Response.json({success:true,result:{...preview,committed:true,...window.wageCommitPatch}});
      }
      const {action,payload:input}=JSON.parse(request.body);
      if(action==="LIST_PAYROLL_SLIPS") return Response.json({slips:window.missingSlips ? null : window.payrollRows??[]});
      if(action==="PREVIEW_PAYROLL_SLIP"){
        if(window.holdPreview)await new Promise(resolve=>window.releasePreview=resolve);
        const netPay=window.previewNet;
        return Response.json({preview:{grossPay:netPay,deductions:0,netBeforeRounding:netPay,netPay}});
      }
      window.commands.push(input);
      const slipId="2b310000-0000-4000-8000-000000000003";
      if(action==="CREATE_PAYROLL_SLIP")return Response.json({success:true,slip:{id:slipId,status:"APPROVED",
        profile_id:input.user_id,month:window.badSlipReceipt?"2000-01":input.month,net_pay:input.expected_net_pay,
        payment:input.payment&&{contractVersion:1,channel:"outside_system",expenseLocationId:null,transferAmount:0,
          branchPaidAmount:0,expectedSourceAmount:window.badPayout?1:input.expected_net_pay}}});
      if(action==="DELETE_PAYROLL_SLIP"&&window.staleSlip){
        window.payrollRows=[{...window.payrollRows[0],status:"APPROVED",payment_revision:1}];
        return Response.json({code:"PAYROLL_SLIP_STALE"},{status:409});
      }
      if(action==="DELETE_PAYROLL_SLIP")return Response.json({success:true,deleted:true,
        result:{status:"deleted",sourceType:"payroll_slip",sourceId:window.badSlipReceipt?slipId:input.slip_id}});
      if(window.disconnectOnce){
        window.disconnectOnce=false;
        throw new TypeError("Failed to fetch");
      }
      if(window.extraFailure && window.extraFailure.operation===input.operation){
        const {body,status}=window.extraFailure;
        window.extraFailure=null;
        return new Response(body,{status});
      }
      if(window.unconfirmed && window.commands.length===1) return Response.json({error:"ยังยืนยันรายการไม่ได้"},{status:503});
      if(window.stale) return Response.json({code:"EXTRA_STALE",error:"ข้อมูลเปลี่ยน กรุณาตรวจยอดใหม่"},{status:409});
      return Response.json({result:input.operation==="preview_delete"
        ? {id:input.id,version:"c".repeat(32),gross:500,restore:500,allocated:300,balance:0,after:200,net:0,paymentRevision:0}
        : input.operation==="delete"?{id:input.id,status:"deleted",after:200}
        : {id:"2b310000-0000-4000-8000-000000000003",status:"approved",net:input.payment?.expectedSourceAmount??0,
          deducted:Math.round((input.amount-(input.payment?.expectedSourceAmount??0))*100)/100}});
    };
    export const useAuthContext=()=>({profile:{id:"owner"}});
    import {useSyncExternalStore} from "react";
    const subscribe=(listener)=>{window.addEventListener("payment-connectivity",listener);return ()=>window.removeEventListener("payment-connectivity",listener)};
    export const useOnlineStatus=()=>useSyncExternalStore(subscribe,()=>window.paymentOnline!==false);
    const refetch=async()=>{};
    const subscribeSummaries=(listener)=>{window.addEventListener("payment-summaries",listener);return ()=>window.removeEventListener("payment-summaries",listener)};
    const noSummaries=[];
    export const useDashboardBranchSummaries=()=>({data:useSyncExternalStore(subscribeSummaries,()=>window.paymentSummaries??noSummaries),refetch,isFetching:false,isError:false});
  `);
  fs.writeFileSync(path.join(directory, "entry.tsx"), `
    import React, {useState} from "react";
    import {createRoot} from "react-dom/client";
    import {ExtraPay} from "@/components/time-tracking/employee/ExtraPay";
    import {WageInput} from "@/components/time-tracking/manager/WageInput";
    import {ManagerEmployeeDirectory} from "@/components/time-tracking/manager/ManagerEmployeeDirectory";
    import {ManagerWorkspace} from "@/components/time-tracking/manager/ManagerWorkspace";
    import {EmployeeWorkspace} from "@/components/time-tracking/employee/EmployeeWorkspace";
    import {PayrollRefresh} from "@/components/time-tracking/PayrollRefresh";
    import {useOnlineStatus} from "@/hooks/useOnlineStatus";
    import {indexEmployeeWork} from "@/components/time-tracking/employee-list";
    import {canManageSystemFeatures} from "@/lib/permissions";
    import {EmployeeSlipList} from "@/components/time-tracking/employee/EmployeeSlipList";
    import {EmployeeTransactionHistory} from "@/components/time-tracking/employee/EmployeeTransactionHistory";
    import {EmployeeFinancialSummary} from "@/components/time-tracking/employee/EmployeeFinancialSummary";
    import {EmployeeDialogs} from "@/components/time-tracking/employee/EmployeeDialogs";
    import {PayrollModal} from "@/components/time-tracking/payroll/PayrollModal";
    import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
    const client=new QueryClient();
    import {WithdrawalAdjustmentModal} from "@/components/time-tracking/WithdrawalAdjustmentModal";
    import {ExpenseLocationChangeModal} from "@/components/time-tracking/ExpenseLocationChangeModal";
    import {buildPayrollSlipDocument} from "@/lib/time-tracking/slip-document";
    import {createTimePayrollSlipPdfFile} from "@/lib/time-tracking/slip-pdf";
    const slip={id:"test-payroll",status:"APPROVED",month:"2025-02",created_at:"2025-03-01T01:00:00Z",daily_wage:0,
      total_days:28,gross_pay:10000,total_deductions:900,net_pay:9100,slip_data:{monthlyWage:10000}};
    window.makePdf=async monthly=>{
      const source=monthly?slip:{...slip,daily_wage:350,slip_data:{},gross_pay:9800,net_pay:8900};
      const doc=buildPayrollSlipDocument({source,employeeName:"สมชาย",generatedAt:slip.created_at});
      const file=await createTimePayrollSlipPdfFile(doc,new AbortController().signal);
      return {rows:doc.workSummary,prefix:await file.slice(0,4).text(),size:file.size};
    };
    const access=canManageSystemFeatures(window.actor);
    const person={id:"employee",name:"สมชาย",monthly_wage:10000,daily_wage:0,debt_remaining_amount:0.49,missing_payroll_months:[]};
    const pending={profile_id:person.id};
    const workByUser=indexEmployeeWork([person],[pending,pending],[pending]);
    function App(){
      const online=useOnlineStatus();
      window.refreshSlips=()=>client.invalidateQueries({queryKey:["timePayrollRefresh"]});
      const [saving,setSaving]=useState(false),[editing,edit]=useState(false);
      const [debtAmount,setDebtAmount]=useState(""), [debtOpen,setDebtOpen]=useState(window.showDebt);
      const [items,update]=useState(["2b310000-0000-4000-8000-000000000002","2b310000-0000-4000-8000-000000000001"].map(id=>({id,gross:500,deducted:500,net:0,payment_revision:0,approved_at:"2026-10-02T10:00:00Z"})));
      const [snapshot,replaceSnapshot]=useState({balance:window.balance,version:"f".repeat(32)});
      window.refreshExtras=(change)=>{
        if(change==="balance")replaceSnapshot({balance:0,version:"e".repeat(32)});
        else if(change==="revision")update(items.map(item=>({...item,payment_revision:1})));
        else if(change==="paid")update(items.map(item=>({...item,net:100,deducted:400,payment_channel:"outside_system"})));
        else if(change==="lock")update(items.map(item=>({...item,report_lock_no:"RPT-1"})));
        else if(change==="newer")update([{...items[0],id:"newer"},...items]);
        else replaceSnapshot({...snapshot});
      };
      return <>
        {window.showPayroll && <QueryClientProvider client={client}>
          <PayrollRefresh online={online} ownerUserId="owner">
            <PayrollModal user={{...person,id:"2b310000-0000-4000-8000-000000000001"}} ownerUserId="owner"
              online={online} canDecide canManage paymentReadError={null} expenseLocations={[]} globalManager onClose={()=>{}}/>
          </PayrollRefresh>
        </QueryClientProvider>}
        <ManagerEmployeeDirectory employeeSearch="" employeeBranchFilter="all" branchOptions={[]} activeEmployeeFilter="all"
          employeePageSize={10} visibleUsers={[person]} online canManage canConfigure={access} filteredUserCount={1} wagePreviewingUserId={null}
          currentEmployeePage={1} onEditWage={()=>edit(true)} workByUser={workByUser} branchPendingCount={3}/>
        {editing && <WageInput employee={{userId:person.id,employeeName:person.name,monthly:true,amount:10000}}
          onClose={()=>edit(false)} online onPreview={(amount,monthly)=>{window.wage=[amount,monthly];edit(false)}}/>}
        <EmployeeSlipList slips={[slip]} online onPreview={id=>window.slip=id}/>
        {debtOpen && <EmployeeDialogs isDebtModalOpen online debtDueDate="2024-02-01" debtDescription="ทดสอบ"
          managedUserId={person.id} debtAmount={debtAmount} setDebtAmount={setDebtAmount}
          saving={saving} setMutation={value=>{setSaving(value);return true}} onCloseDebt={()=>setDebtOpen(false)}
          setDebtDescription={()=>{}} loadData={async()=>{}}/>}
        {window.showAdjustment && <WithdrawalAdjustmentModal currentAmount={1000} closedSlipFloor={300}
          managerMode={false} locations={[]} onClose={()=>{}} onSubmit={async value=>{window.commands.push(value.reason);return true}}/>}
        {window.showDecision && <ExpenseLocationChangeModal paymentAmount={100} amountLabel="ส่วนต่าง"
          locations={[{id:"branch",name:"สาขา"}]} onClose={()=>{}}
          onSubmit={async(_,comment)=>{window.commands.push(comment);return true}}/>}
        {window.showHistory && <EmployeeFinancialSummary data={{wageInfo:{remainingBalance:0.01,totalDebt:0.49,totalDays:1}}} />}
        {window.showHistory && <EmployeeTransactionHistory
          transactions={[{id:"a",type:"DEBT",amount:500.49},{id:"b",type:"WITHDRAWAL",amount:300.75}]}
          adjustmentSummaryByWithdrawal={new Map()} adjustmentsByWithdrawal={new Map()}
          deductions={[
            {id:"1",parent_debt_id:"a",amount:100.25,applied_month:"2026-02"},
            {id:"2",parent_debt_id:"b",amount:200,applied_month:"2026-03"},
            {id:"3",parent_debt_id:"a",amount:300,applied_month:"2026-01"},
          ]}/>}
        <ExtraPay employee={person.name} userId="employee" online busy={saving} setSaving={setSaving}
          locations={[]} detail={{items,...snapshot}} canManage={access}
          refresh={async()=>{if(window.commands.at(-1).operation==="delete")update(items.slice(1))}}/>
      </>;
    }
    function WageApp(){
      const online=useOnlineStatus(),profile={...window.actor,id:"owner"};
      const workspace=window.wageScenario==="employee"?<EmployeeWorkspace online={online} profile={profile}/>
        :<ManagerWorkspace online={online} locations={[]} profile={profile}/>;
      window.refreshManager=()=>client.invalidateQueries({queryKey:["timePayrollRefresh"]});
      return <QueryClientProvider client={client}>{["employee","audit","permission"].includes(window.wageScenario)
        ? <PayrollRefresh online ownerUserId="owner">{workspace}</PayrollRefresh> : workspace}</QueryClientProvider>;
    }
    createRoot(document.getElementById("root")).render(window.wageScenario?<WageApp/>:<App/>);
  `);
  // Next ships the compiler already used by this application.
  const compiler = require("next/dist/compiled/webpack/webpack");
  compiler.init();
  await new Promise<void>((resolve, reject) => compiler.webpack({
    mode:"development",entry:path.join(directory,"entry.tsx"),
    output:{path:directory,publicPath:"/",filename:"bundle.js"},devtool:false,
    resolve:{extensions:[".tsx",".ts",".js"],modules:[path.join(root,"node_modules")],
      alias:{"../LazyPaymentAllocationModal":path.join(directory,"stubs.ts"),"@/lib/auth-fetch":path.join(directory,"stubs.ts"),"@/components/AuthProvider":path.join(directory,"stubs.ts"),
      "@/hooks/useOnlineStatus":path.join(directory,"stubs.ts"),"@/hooks/useDashboardOverview":path.join(directory,"stubs.ts"),"@":path.join(root,"src")}},
    module:{parser:{javascript:{dynamicImportMode:"eager"}},rules:[{test:/\.tsx?$/,use:path.join(directory,"loader.cjs")}]},
  },(error: Error | null, stats: {hasErrors:()=>boolean;toString:()=>string})=>{
    if(error || stats.hasErrors()) reject(error || new Error(stats.toString())); else resolve();
  }));
  bundle=fs.readFileSync(path.join(directory,"bundle.js"),"utf8");
});

async function open(page: import("@playwright/test").Page, role: string, balance: number, width: number) {
  page.on("pageerror", error => { throw error; });
  await page.setViewportSize({width,height:850});
  await page.route("http://localhost:7777/",route=>route.fulfill({contentType:"text/html",body:'<html><body><div id="root"></div></body></html>'}));
  await page.goto("http://localhost:7777/");
  await page.evaluate(({role,balance}) => Object.assign(window, {
    actor:{role:role==="manager"?"admin":role,canAccessSystemManager:role==="manager",canManageTimePayroll:role==="admin"},
    balance,commands:[],
  }) && true,{role,balance});
  await page.addScriptTag({content:bundle});
  if(!await page.evaluate(()=>Reflect.get(window,"wageScenario")))await expect(page.getByText("ประวัติเงินพิเศษ",{exact:false})).toBeVisible();
}
async function openEmployee(page: import("@playwright/test").Page){
  await page.addInitScript(()=>Reflect.set(window,"wageScenario","employee"));
  await open(page,"user",0,390);
  await expect(page.getByText("฿1,234",{exact:true})).toBeVisible();
}
const pendingWithdrawal={id:"2b310000-0000-4000-8000-000000000004",type:"WITHDRAWAL",status:"PENDING",
  profile_id:"owner",amount:500,payment_revision:0,expense_location_id:null,created_at:"2026-09-01T00:00:00Z"};

const lockedWithdrawal={...pendingWithdrawal,status:"APPROVED",amount:1000,report_lock_no:"R-1"};
const adjustmentId="2b310000-0000-4000-8000-000000000005";
const originalSummary={withdrawalId:lockedWithdrawal.id,latestTarget:1000,closedSlipFloor:0,
  latestApprovedAdjustmentId:null,pendingAdjustmentId:null};
for(const change of ["empty","offline","changed","pending","failed","missing","floor","unlocked","valid"]){
  test(`adjustment submission checks latest data and receipt — ${change}`,async({page})=>{
    await page.addInitScript(state=>{Object.assign(window,state);},{employeeRows:[lockedWithdrawal],
      withdrawalSummaries:[originalSummary],adjustReceipt:change==="empty"?null:{success:true,result:{id:adjustmentId,status:"pending"}}});
    await openEmployee(page);
    await page.getByRole("button",{name:"ปรับยอดเบิก",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"ปรับยอดเบิกเงิน"});
    await dialog.getByRole("spinbutton",{name:/ยอดเบิกใหม่/}).fill("600");
    const submit=dialog.getByRole("button",{name:"ส่งคำขอ"});
    await expect(submit).toBeEnabled();
    const patch=change==="changed"?{latestTarget:500,latestApprovedAdjustmentId:adjustmentId}
      :change==="pending"?{pendingAdjustmentId:adjustmentId}:change==="floor"?{closedSlipFloor:200}:{};
    await page.evaluate(async state=>{
      Object.assign(window,state);
      window.dispatchEvent(new Event("payment-connectivity"));
      await Reflect.get(window,"refreshManager")();
    },{paymentOnline:change!=="offline",employeeRows:[{...lockedWithdrawal,report_lock_no:change==="unlocked"?null:"R-1"}],
      employeeStatus:change==="failed"?503:0,withdrawalSummaries:change==="missing"?[]:[{...originalSummary,...patch}]});
    if(change==="empty"||change==="valid"){
      await submit.click();
      if(change==="valid")await expect(dialog).toHaveCount(0);
      else await expect(dialog.getByRole("alert")).toContainText("ไม่ทราบผล");
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{
        action:"REQUEST_WITHDRAWAL_ADJUSTMENT",payload:{withdrawal_id:lockedWithdrawal.id,expected_base_amount:1000,target_amount:600}}]);
    }else{
      await expect(submit).toBeDisabled({timeout:2000});
      await expect(dialog.getByRole("alert")).toBeVisible();
      await dialog.getByRole("button",{name:"ยกเลิก"}).click();
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
    }
  });
}

for(const valid of [false,true]){
  test(`withdraw adjustment matches the pending request — ${valid}`,async({page})=>{
    const alerts:string[]=[];
    page.on("dialog",async dialog=>{
      if(dialog.type()==="alert")alerts.push(dialog.message());
      await dialog.accept();
    });
    await page.addInitScript(state=>{Object.assign(window,state);},{
      employeeRows:[lockedWithdrawal],withdrawalSummaries:[{...originalSummary,pendingAdjustmentId:adjustmentId}],
      adjustmentRows:[{id:adjustmentId,status:"PENDING",parent_debt_id:lockedWithdrawal.id,amount:600,adjustment_base_amount:1000}],
      adjustReceipt:{success:true,result:{id:valid?adjustmentId:lockedWithdrawal.id,status:"withdrawn"}}});
    await openEmployee(page);
    const button=page.getByRole("button",{name:"ถอนคำขอ",exact:true});
    await button.click();
    await expect(button).toBeEnabled();
    expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{
      action:"WITHDRAW_WITHDRAWAL_ADJUSTMENT",payload:{adjustment_id:adjustmentId}}]);
    expect(alerts).toEqual(valid?[]:[expect.stringContaining("ไม่ทราบผลการถอนคำขอ")]);
  });
}

test("manager adjustment allows explicit outside settlement",async({page})=>{
  await page.addInitScript(state=>{Object.assign(window,state);},{wageScenario:"employee",employeeRows:[lockedWithdrawal],
    withdrawalSummaries:[originalSummary],adjustReceipt:{success:true,result:{id:adjustmentId,status:"approved"}}});
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:"ปรับยอดเบิก",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"ปรับยอดเบิกเงิน"});
  await dialog.getByRole("spinbutton",{name:/ยอดเบิกใหม่/}).fill("0");
  const submit=dialog.getByRole("button",{name:"บันทึกและอนุมัติ"});
  await expect(submit).toBeDisabled();
  await dialog.getByRole("combobox").selectOption("__central_outside_system__");
  await submit.click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{
    action:"ADMIN_REQUEST_WITHDRAWAL_ADJUSTMENT",url:"/api/lanflow/time-tracking/admin",
    payload:{withdrawal_id:lockedWithdrawal.id,expected_base_amount:1000,target_amount:0,expense_location_id:null}}]);
});

for(const kind of ["transaction","payroll_slip"])for(const change of ["valid","empty","wrong","error","revision","locked","removed","failed","revoked"]){
  test(`payment edit verifies source and allocation — ${kind} ${change}`,async({page})=>{
    const row={id:pendingWithdrawal.id,created_at:pendingWithdrawal.created_at,profile_id:"2b310000-0000-4000-8000-000000000001",
      status:"APPROVED",payment_revision:2,...(kind==="transaction"?{type:"WITHDRAWAL",amount:500}
        :{net_pay:500,month:"2026-09",gross_pay:500,total_deductions:0}),
      payment_channel:"branch_and_transfer",payment_transfer_amount:0,expense_location_id:adjustmentId};
    const payment={contractVersion:1,channel:"outside_system",expenseLocationId:null,
      expectedSourceAmount:change==="wrong"?501:500,transferAmount:0,branchPaidAmount:0};
    await page.addInitScript(state=>{Object.assign(window,state);},{wageScenario:"permission",
      employeeRows:[row],payrollRows:[row],paymentError:change==="error",
      changeReceipt:change==="empty"?null:{success:true,result:{status:"updated",payment}}});
    await open(page,"manager",0,390);
    await page.getByRole("button",{name:kind==="transaction"?/จัดการปฏิทินวันทำงานของ/:/จัดการสลิปเงินเดือนของ/}).click();
    await page.getByRole("button",{name:"เปลี่ยนวิธีจ่าย",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"เปลี่ยนวิธีจ่าย",exact:true});
    await dialog.getByText("จ่ายนอกระบบ",{exact:true}).click();
    const submit=dialog.getByRole("button",{name:"บันทึก",exact:true});
    await expect(submit).toBeEnabled();
    if(["revision","locked","removed","failed","revoked"].includes(change)){
      const rows=change==="removed"?[]:[{...row,...(change==="locked"?{report_lock_no:"R2"}:change==="revision"?{payment_revision:3}:{})}];
      await page.evaluate(async state=>{
        Object.assign(window,state);
        await Reflect.get(window,"refreshManager")();
      },{employeeRows:rows,payrollRows:rows,managerStatus:change==="failed"?503:0,noManage:change==="revoked"});
      await expect(submit).toBeDisabled({timeout:1500});
      await expect(dialog.getByRole("alert")).toBeVisible();
      if(change==="failed")await expect(dialog.getByRole("alert")).toContainText("โหลดข้อมูล");
      if(change==="revoked")await expect(dialog.getByRole("alert")).toContainText("ไม่มีสิทธิ์");
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
      return;
    }
    await submit.click();
    if(change==="valid")await expect(dialog).toHaveCount(0);
    else await expect(dialog.getByRole("alert")).toContainText("ไม่ทราบผล",{timeout:1500});
    expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{action:"CHANGE_PAYMENT_ALLOCATION",
      payload:{source_type:kind,source_id:row.id,payment:{channel:"outside_system",expectedSourceAmount:500,
        expectedPaymentRevision:2,requestId:expect.any(String)}}}]);
  });
}

for(const manager of [false,true])for(const change of ["valid","empty","status","offline","identity",...(manager?["payment"]:[])]){
  test(`withdrawal creation confirms receipt and current connectivity — ${manager} ${change}`,async({page})=>{
    const alerts:string[]=[];
    page.on("dialog",async dialog=>{alerts.push(dialog.message());await dialog.accept();});
    const receipt=change==="empty"?null:{success:true,result:{id:change==="identity"?"invalid-id":adjustmentId,status:change==="status"?"rejected":manager?"approved":"pending",
      ...(manager?{payment:{contractVersion:1,channel:"outside_system",expenseLocationId:null,
        expectedSourceAmount:change==="payment"?501:500,transferAmount:0,branchPaidAmount:0}}:{})}};
    await page.addInitScript(state=>{Object.assign(window,state);},{wageScenario:"employee",withdrawalReceipt:receipt});
    await open(page,manager?"manager":"user",0,390);
    await page.getByRole("button",{name:"ขอเบิกเงินตนเอง",exact:true}).click();
    const amount=page.getByRole("dialog",{name:"ขอเบิกเงินตนเอง"});
    await amount.getByRole("spinbutton").fill("500");
    if(change==="offline"){
      await page.evaluate(()=>{Reflect.set(window,"paymentOnline",false);window.dispatchEvent(new Event("payment-connectivity"));});
    }
    await amount.getByRole("button",{name:"ยืนยัน",exact:true}).click();
    if(manager&&change!=="offline"){
      await page.getByRole("dialog",{name:"เลือกวันที่รายการ"}).getByRole("button",{name:"ยืนยัน",exact:true}).click();
      const payment=page.getByRole("dialog",{name:"เลือกวิธีจ่าย"});
      await payment.getByText("จ่ายนอกระบบ",{exact:true}).click();
      await payment.getByRole("button",{name:"สร้างและอนุมัติ",exact:true}).click();
      if(change==="valid")await expect(payment).toHaveCount(0);
      else await expect(payment.getByRole("alert")).toContainText("ไม่ทราบผล",{timeout:1500});
    }else if(change!=="valid")await expect.poll(()=>alerts.length,{timeout:1500}).toBe(1);
    if(change==="offline"){
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
      await expect(page.getByRole("dialog",{name:"เลือกวันที่รายการ"})).toHaveCount(0);
    }else{
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{
        action:manager?"ADMIN_REQUEST_WITHDRAWAL":"REQUEST_WITHDRAWAL",payload:{amount:500}}]);
      if(!manager&&change!=="valid")expect(alerts[0]).toContain("ไม่ทราบผล");
    }
  });
}

const decisionBranch={id:"2b310000-0000-4000-8000-000000000006",name:"สาขาทดสอบ",active:true};
async function openDecision(page:import("@playwright/test").Page,receipt:unknown,approve=true,branches=[decisionBranch]){
  const profile_id="2b310000-0000-4000-8000-000000000001";
  await page.addInitScript(state=>{Object.assign(window,state);},{
    wageScenario:"permission",employeeRows:[{...lockedWithdrawal,profile_id}],
    withdrawalSummaries:[{...originalSummary,pendingAdjustmentId:adjustmentId}],
    adjustmentRows:[{id:adjustmentId,type:"ADJUSTMENT",profile_id,status:"PENDING",parent_debt_id:lockedWithdrawal.id,amount:600,adjustment_base_amount:1000}],
    managerBranches:branches,decisionReceipt:receipt});
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:/จัดการปฏิทินวันทำงานของ/}).click();
  await page.getByRole("button",{name:approve?"อนุมัติ":"ปฏิเสธ",exact:true}).click();
  return page.getByRole("dialog",{name:approve?"เลือกวิธีจ่าย":"ปฏิเสธรายการ",exact:true});
}

for(const change of ["valid","empty","wrong","removed","outside","offline","lost","failed"]){
  test(`adjustment decision verifies selection and result — ${change}`,async({page})=>{
    const receipt={success:true,result:{id:change==="wrong"?lockedWithdrawal.id:adjustmentId,status:"approved"}};
    const dialog=await openDecision(page,change==="empty"?null:receipt,true,change==="outside"?[]:[decisionBranch]);
    const submit=dialog.getByRole("button",{name:"อนุมัติ",exact:true});
    const select=dialog.getByRole("combobox");
    await expect(dialog).toBeVisible();
    if(["removed","offline","lost","failed"].includes(change)){
      await page.evaluate(async state=>{
        Object.assign(window,state);
        window.dispatchEvent(new Event("payment-connectivity"));
        await Reflect.get(window,"refreshManager")();
      },{managerBranches:change==="removed"?[]:[decisionBranch],paymentOnline:change!=="offline",
        noDecision:change==="lost",managerStatus:change==="failed"?503:0});
      await expect(submit).toBeDisabled({timeout:1600});
      await expect(dialog.getByRole("alert")).toBeVisible();
      if(change==="removed")await expect(select).toHaveValue("");
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
      return;
    }
    if(change==="outside"){
      await expect(select).toHaveValue("",{timeout:1500});
      await select.selectOption("__central_outside_system__");
    }
    await submit.click();
    if(change==="valid"||change==="outside")await expect(dialog).toHaveCount(0);
    else await expect(dialog.getByRole("alert")).toContainText("ไม่ทราบผล",{timeout:1800});
    expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{action:"DECIDE_WITHDRAWAL_ADJUSTMENT",
      payload:{adjustment_id:adjustmentId,status:"APPROVED",expense_location_id:change==="outside"?null:decisionBranch.id}}]);
  });
}

for(const change of ["valid","wrong","offline","lost","failed"]){
  test(`adjustment rejection checks state after entering a reason — ${change}`,async({page})=>{
    const alerts:string[]=[];
    page.on("dialog",async dialog=>{alerts.push(dialog.message());await dialog.accept();});
    const dialog=await openDecision(page,{success:true,result:{id:adjustmentId,status:change==="wrong"?"approved":"rejected"}},false);
    await dialog.getByRole("textbox").fill("ทดสอบ");
    await page.evaluate(async state=>{
      Object.assign(window,state);
      window.dispatchEvent(new Event("payment-connectivity"));
      await Reflect.get(window,"refreshManager")();
    },{paymentOnline:change!=="offline",noDecision:change==="lost",managerStatus:change==="failed"?503:0});
    await dialog.getByRole("button",{name:"ยืนยัน",exact:true}).click();
    await expect(dialog).toHaveCount(0);
    if(change!=="valid")await expect.poll(()=>alerts.length,{timeout:1500}).toBe(1);
    if(change==="wrong")expect(alerts[0]).toContain("ไม่ทราบผล");
    expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject(["valid","wrong"].includes(change)
      ?[{action:"DECIDE_WITHDRAWAL_ADJUSTMENT",payload:{adjustment_id:adjustmentId,status:"REJECTED",admin_comment:"ทดสอบ"}}]:[]);
  });
}

for(const valid of [false,true])test(`debt decision checks the source receipt — ${valid}`,async({page})=>{
  const alerts:string[]=[];
  page.on("dialog",async dialog=>{alerts.push(dialog.message());await dialog.accept();});
  await page.addInitScript(state=>{Object.assign(window,state);},{wageScenario:"permission",
    employeeRows:[{...pendingWithdrawal,type:"DEBT",profile_id:"2b310000-0000-4000-8000-000000000001"}],
    decisionReceipt:{success:true,result:{status:"approved",sourceType:"transaction",sourceId:valid?pendingWithdrawal.id:adjustmentId}}});
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:/จัดการปฏิทินวันทำงานของ/}).click();
  await page.getByRole("button",{name:"อนุมัติ",exact:true}).click();
  await page.getByRole("dialog",{name:"อนุมัติรายการ"}).getByRole("button",{name:"ยืนยัน",exact:true}).click();
  await expect(page.getByRole("button",{name:"อนุมัติ",exact:true})).toBeEnabled();
  expect(alerts).toEqual(valid?[]:[expect.stringContaining("ไม่ทราบผล")]);
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{action:"APPROVE_TRANSACTION",
    payload:{transaction_id:pendingWithdrawal.id,status:"APPROVED"}}]);
});

for(const change of ["unchanged","reversed","replaced","pending","missing","zero"]){
  test(`adjusted withdrawal confirms the displayed amount — ${change}`,async({page})=>{
    const row={...pendingWithdrawal,status:"APPROVED",amount:1000};
    const summary={withdrawalId:row.id,latestTarget:change==="zero"?0:1500,
      latestApprovedAdjustmentId:"2b310000-0000-4000-8000-000000000005",pendingAdjustmentId:null};
    await page.addInitScript(({row,summary})=>{Object.assign(window,{wageScenario:"employee",employeeRows:[row],
      withdrawalSummaries:[summary]});},{row,summary});
    await open(page,"manager",0,390);
    await page.getByRole("button",{name:"ลบ",exact:true}).click();
    const dialog=page.getByRole("alertdialog",{name:"ลบรายการเบิกหรือหนี้"});
    const confirm=dialog.getByRole("button",{name:"ยืนยันลบ"});
    await expect(confirm).toBeEnabled();
    await expect(dialog).toContainText(change==="zero"?"ยอดเบิกปัจจุบัน ฿0":"ยอดเบิกปัจจุบัน ฿1,500");
    const other="2b310000-0000-4000-8000-000000000006";
    const patch=change==="reversed"?{latestApprovedAdjustmentId:null,latestTarget:1000}
      :change==="replaced"?{latestApprovedAdjustmentId:other}:change==="pending"?{pendingAdjustmentId:other}:{};
    await page.evaluate(async rows=>{
      Reflect.set(window,"withdrawalSummaries",rows);
      await Reflect.get(window,"refreshManager")();
    },change==="missing"?[]:[{...summary,...patch}]);
    if(change==="unchanged"||change==="zero"){
      await confirm.click();
      await expect(dialog).toHaveCount(0);
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{
        url:"/api/lanflow/time-tracking/admin",payload:{transaction_id:row.id,expected:{
          amount:1000,latestTarget:summary.latestTarget,latestApprovedAdjustmentId:summary.latestApprovedAdjustmentId,
          pendingAdjustmentId:null}},
      }]);
    }else{
      await expect(confirm).toBeDisabled({timeout:1500});
      await expect(dialog.getByRole("alert")).toBeVisible();
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
    }
  });
}

for(const change of ["approved","gone","failed","locked","offline","unchanged","wrongReceipt","emptyReceipt","conflict","revision","amount","cancelled"]){
  test(`withdrawal delete checks ${change}`,async({page})=>{
    await page.addInitScript(row=>{Object.assign(window,{employeeRows:[row]});},pendingWithdrawal);
    await openEmployee(page);
    await page.getByRole("button",{name:"ลบ",exact:true}).click();
    const dialog=page.getByRole("alertdialog",{name:"ลบรายการเบิกหรือหนี้"});
    const confirm=dialog.getByRole("button",{name:"ยืนยันลบ"});
    await expect(confirm).toBeEnabled();
    const patch=change==="approved"?{status:"APPROVED"}:change==="locked"?{report_lock_no:"RPT-1"}:
      change==="revision"?{payment_revision:1}:change==="amount"?{amount:501}:change==="cancelled"?{cancelled_at:"2026-09-02T00:00:00Z"}:{};
    await page.evaluate(async state=>{
      Object.assign(window,state);
      window.dispatchEvent(new Event("payment-connectivity"));
      await Reflect.get(window,"refreshManager")();
    },{employeeRows:change==="gone"?[]:[{...pendingWithdrawal,...patch}],employeeStatus:change==="failed"?503:0,
      paymentOnline:change!=="offline",wrongDelete:change==="wrongReceipt",emptyDelete:change==="emptyReceipt",
      failedDelete:change==="conflict"});
    if(["approved","gone","failed","locked","offline","revision","amount","cancelled"].includes(change)){
      await expect(confirm).toBeDisabled({timeout:1500});
      await expect(dialog.getByRole("alert")).toBeVisible();
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
      return;
    }
    await confirm.click();
    if(change==="unchanged")await expect(dialog).toHaveCount(0);
    else await expect(dialog.getByRole("alert")).toContainText(change==="conflict"?"รายการเปลี่ยนแล้ว":"ไม่ทราบผลการลบ",{timeout:1500});
    expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{
      url:"/api/lanflow/time-tracking/user",action:"DELETE_TRANSACTION",payload:{transaction_id:pendingWithdrawal.id,
        expected:{status:"PENDING",type:"WITHDRAWAL",amount:500,payment_revision:0,expense_location_id:null}},
    }]);
  });
}

test("employee month switch never shows prior wages under the new month",async({page})=>{
  await openEmployee(page);
  await page.evaluate(()=>Reflect.set(window,"waitForMonth",true));
  await page.getByRole("button",{name:"เดือนก่อน"}).click();
  await page.waitForFunction(()=>Reflect.get(window,"releaseMonth"));
  await expect(page.getByText(/฿1,234/)).toHaveCount(0);
  await expect(page.getByRole("button",{name:/^\d{4}-\d{2}-01/})).toBeDisabled();
  await page.evaluate(()=>Reflect.get(window,"releaseMonth")());
  await expect(page.getByText("฿5,678",{exact:true})).toBeVisible();
});
test("failed employee month can return to the last loaded month",async({page})=>{
  await openEmployee(page);
  await page.evaluate(()=>Reflect.set(window,"employeeStatus",503));
  await page.getByRole("button",{name:"เดือนก่อน"}).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText(/฿1,234/)).toHaveCount(0);
  await page.evaluate(()=>Reflect.set(window,"employeeStatus",0));
  await page.getByRole("button",{name:"กลับไปเดือนเดิม"}).click();
  await expect(page.getByText("฿1,234",{exact:true})).toBeVisible();
});
for(const status of [401,403])test(`employee clears wages after ${status} but keeps a same-month snapshot on 503`,async({page})=>{
  await openEmployee(page);
  const refresh=(code:number)=>page.evaluate(async code=>{
    Reflect.set(window,"employeeStatus",code);
    await Reflect.get(window,"refreshManager")();
  },code);
  await refresh(503);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("฿1,234",{exact:true})).toBeVisible();
  await refresh(status);
  await expect(page.getByText(/฿1,234/)).toHaveCount(0);
  await expect(page.getByRole("button",{name:"โหลดอีกครั้ง"})).toBeVisible();
});
test("empty employee response shows a retry instead of crashing",async({page})=>{
  await page.addInitScript(()=>Object.assign(window,{wageScenario:"employee",missingEmployee:true})&&true);
  await open(page,"user",0,390);
  await expect(page.getByRole("button",{name:"โหลดอีกครั้ง"})).toBeVisible();
  await page.evaluate(()=>Reflect.set(window,"missingEmployee",false));
  await page.getByRole("button",{name:"โหลดอีกครั้ง"}).click();
  await expect(page.getByText("฿1,234",{exact:true})).toBeVisible();
});
async function refreshAccess(page: import("@playwright/test").Page, revoked:boolean, managerStatus=0){
  await page.evaluate(async state=>{
    Object.assign(window,state);
    await Reflect.get(window,"refreshManager")();
  },{revoked,managerStatus});
}
for(const stage of ["editor","confirm","late-preview","extra"])test(`compensation access loss clears ${stage}`,async({page})=>{
  await page.addInitScript(()=>Reflect.set(window,"wageScenario","permission"));
  await open(page,"manager",0,390);
  const edit=page.getByRole("button",{name:/แก้ไขค่าแรงรายเดือนของ/,includeHidden:true});
  const input=page.getByLabel("ค่าแรงเหมาจ่ายรายเดือน (บาท)");
  const confirm=page.getByRole("button",{name:"ยืนยันแก้ค่าแรง",exact:true});
  const extra=page.getByLabel("เงินพิเศษ (บาท)");
  if(stage==="extra"){
    await page.getByRole("button",{name:/จัดการปฏิทินวันทำงานของ/}).click();
    await page.getByRole("button",{name:"เงินพิเศษ",exact:true}).click();
    await extra.fill("200");
  }else{
    await edit.click();
    await input.fill("12000");
    if(stage==="late-preview")await page.evaluate(()=>Reflect.set(window,"waitPreview",true));
    if(stage!=="editor")await page.getByRole("button",{name:"ยืนยัน",exact:true}).click();
    if(stage==="late-preview")await page.waitForFunction(()=>Reflect.get(window,"releasePreview"));
    if(stage==="confirm")await expect(confirm).toBeEnabled();
  }
  await refreshAccess(page,true);
  await expect(edit).toHaveCount(0);
  if(stage==="late-preview")await page.evaluate(()=>Reflect.get(window,"releasePreview")());
  await expect(input.or(confirm).or(extra)).toHaveCount(0,{timeout:1200});
  await refreshAccess(page,false);
  await expect(edit).toHaveCount(1);
  await expect(input.or(confirm).or(extra)).toHaveCount(0);
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
});

test("revoked compensation access hides cached payment details when employee refresh fails",async({page})=>{
  await page.addInitScript(()=>Object.assign(window,{wageScenario:"permission",extraHistory:[{
    id:"history",gross:250,net:250,deducted:0,approved_at:"2026-10-01T00:00:00Z",payment_channel:"outside_system",
  }]})&&true);
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:/จัดการปฏิทินวันทำงานของ/}).click();
  const channel=page.getByText("จ่ายนอกระบบ",{exact:true});
  await expect(channel).toBeVisible();
  await page.evaluate(()=>Reflect.set(window,"employeeStatus",503));
  await refreshAccess(page,false);
  await expect(channel).toBeVisible();
  await refreshAccess(page,true);
  await expect(channel).toHaveCount(0);
  await expect(page.getByText("จ่ายสุทธิ ฿250.00",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"เปลี่ยนวิธีจ่าย"})).toHaveCount(0);
});

test("attendance without a revision remains readable but cannot start an edit",async({page})=>{
  await page.addInitScript(()=>Reflect.set(window,"wageScenario","permission"));
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:/จัดการปฏิทินวันทำงานของ/}).click();
  const first=page.getByRole("button",{name:/^\d{4}-\d{2}-01/});
  await expect(first).toBeDisabled({timeout:1200});
  await page.evaluate(()=>Reflect.set(window,"revision","a".repeat(32)));
  await refreshAccess(page,false);
  await expect(first).toBeEnabled();
  await first.click();
  await expect(first).toHaveAccessibleName(/ครึ่งวัน/);
  await page.evaluate(()=>Reflect.set(window,"revision","b".repeat(32)));
  await refreshAccess(page,false);
  await expect(page.getByRole("button",{name:"บันทึกปฏิทิน",exact:true})).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("ข้อมูลเปลี่ยน");
});
const auditAdmin={id:"2b310000-0000-4000-8000-000000000001",name:"ทดสอบ"};
const auditEvent={
  id:"2b310000-0000-4000-8000-000000000002",admin_id:auditAdmin.id,created_at:"2026-10-02T10:00:00Z",
  action:"RECALCULATE_WAGE_DEDUCTIONS",comment:null,old_data:{dailyWage:350,totalDeduction:0},
  new_data:{monthly:true,dailyWage:10000,totalDeduction:300},
};
async function openAudit(page: import("@playwright/test").Page, auditRows: unknown){
  page.setDefaultTimeout(3500);
  await page.addInitScript(state=>Object.assign(window,state)&&true,{wageScenario:"audit",auditAdmin,auditRows});
  await open(page,"manager",0,390);
  await page.getByLabel("ดูประวัติของแอดมิน").selectOption(auditAdmin.id);
  return page.getByRole("dialog");
}
test("audit distinguishes empty history from missing and misdirected records",async({page})=>{
  const dialog=await openAudit(page,[]);
  await expect(dialog).toContainText("ไม่มีประวัติ");
  for(const rows of [null,[{...auditEvent,admin_id:auditEvent.id}],[null]]){
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.evaluate(value=>Reflect.set(window,"auditRows",value),rows);
    await page.getByLabel("ดูประวัติของแอดมิน").selectOption(auditAdmin.id);
    await expect(dialog.getByRole("alert")).toHaveText("โหลดประวัติไม่สำเร็จ");
  }
});
test("audit preserves incomplete wage evidence without inventing zero",async({page})=>{
  const dialog=await openAudit(page,[{...auditEvent,new_data:{monthly:true}}]);
  await expect(dialog).toContainText("฿350/วัน · ยอดหัก ฿0.00");
  await expect(dialog).toContainText('{"monthly":true}');
});
for(const status of [200,401,403])test(`audit closes on access loss after refresh ${status}`,async({page})=>{
  const dialog=await openAudit(page,[auditEvent]);
  await expect(dialog).toContainText("฿10,000/เดือน · ยอดหัก ฿300.00");
  const refresh=(code:number)=>page.evaluate(async code=>{
    Object.assign(window,{managerStatus:code===200?0:code,revoked:code===200});
    await Reflect.get(window,"refreshManager")();
  },code);
  await refresh(503);
  await expect(dialog).toBeVisible();
  await refresh(status);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("ดูประวัติของแอดมิน")).toHaveCount(0);
});
for(const stage of ["preview","commit"])for(const field of ["valid","profile","wage","digest","months",...(stage==="commit"?["noop"]:[])]){
  test(`wage results must match the requested employee and amount — ${stage} ${field}`,async({page})=>{
    const patch=field==="profile"?{profileId:pendingWithdrawal.id}:field==="wage"?{newWage:9999}
      :field==="digest"?{digest:"b".repeat(stage==="preview"?3:64)}:field==="months"?{months:[null]}
      :field==="noop"?{oldWage:12000,noOp:true,committed:false}:{};
    await page.addInitScript(({stage,patch})=>{Object.assign(window,{wageScenario:"permission",
      [stage==="preview"?"wagePreviewPatch":"wageCommitPatch"]:patch});},{stage,patch});
    await open(page,"manager",0,390);
    await page.getByRole("button",{name:/แก้ไขค่าแรงรายเดือนของ/}).click();
    await page.getByLabel("ค่าแรงเหมาจ่ายรายเดือน (บาท)").fill("12000");
    await page.getByRole("button",{name:"ยืนยัน",exact:true}).click();
    if(stage==="preview"&&field!=="valid"){
      await expect(page.getByRole("alert")).toContainText("ตรวจผลกระทบ",{timeout:1500});
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
      return;
    }
    const dialog=page.getByRole("alertdialog");
    await dialog.getByRole("button",{name:"ยืนยันแก้ค่าแรง",exact:true}).click();
    if(stage==="commit"&&!["valid","noop"].includes(field))await expect(dialog.getByRole("alert")).toContainText("ยืนยันผล",{timeout:1500});
    else await expect(dialog).toHaveCount(0);
  });
}

for(const net of [0,500])for(const stage of ["valid","form","preview",...(net>0?["payment"]:[])]){
  test(`slip creation rechecks permission before recording — ${net} ${stage}`,async({page})=>{
    await page.addInitScript(state=>{Object.assign(window,state);},{wageScenario:"permission",payrollRows:[],
      previewNet:net,holdSlipPreview:stage==="preview"});
    await open(page,"manager",0,390);
    await page.getByRole("button",{name:/จัดการสลิปเงินเดือนของ/}).click();
    await page.getByRole("button",{name:"สร้างสลิปเงินเดือน",exact:true}).click();
    const form=page.getByRole("dialog",{name:"สร้างสลิปเงินเดือน",exact:true});
    const confirm=form.getByRole("button",{name:"ยืนยันสร้างสลิป",exact:true});
    const revoke=()=>page.evaluate(async()=>{
      Reflect.set(window,"noManage",true);await Reflect.get(window,"refreshManager")();
    });
    if(stage==="form"){
      await revoke();await expect(confirm).toBeDisabled({timeout:1500});
      expect(await page.evaluate(()=>Reflect.get(window,"previewCalls")??0)).toBe(0);
    }else{
      await confirm.click();
      if(stage==="preview"){
        await page.waitForFunction(()=>Reflect.get(window,"releaseSlipPreview"));
        await revoke();
        await page.evaluate(()=>Reflect.get(window,"releaseSlipPreview")());
        await expect(form.getByRole("alert")).toBeVisible({timeout:1500});
        await expect(page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true})).toHaveCount(0);
      }else if(net>0){
        const payment=page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true});
        await payment.getByText("จ่ายนอกระบบ",{exact:true}).click();
        const save=payment.getByRole("button",{name:"สร้างและอนุมัติ",exact:true});
        if(stage==="payment"){await revoke();await expect(save).toBeDisabled({timeout:1500});}
        else {await save.click();await expect(payment).toHaveCount(0);}
      }else await expect(form).toHaveCount(0);
    }
    const commands=await page.evaluate(()=>Reflect.get(window,"commands"));
    if(stage==="valid")expect(commands).toMatchObject([{action:"CREATE_PAYROLL_SLIP",payload:{expected_net_pay:net}}]);
    else expect(commands).toEqual([]);
  });
}

for(const stage of ["initial","refresh"])for(const shape of ["valid","transactions","adjustments","summaries","deductions","slips"]){
  test(`employee histories reject incomplete rows and recover — ${stage} ${shape}`,async({page})=>{
    const patch=shape==="transactions"?{transactions:[null]}:shape==="adjustments"?{adjustments:[null]}
      :shape==="summaries"?{adjustmentSummaries:{}}:shape==="deductions"?{deductions:[null]}
      :shape==="slips"?{slips:[null]}:{};
    await page.addInitScript(state=>{Object.assign(window,state);},{wageScenario:"employee",
      employeeReadPatch:stage==="initial"?patch:{}});
    await open(page,"user",0,390);
    if(stage==="refresh"){
      await expect(page.getByText("฿1,234",{exact:true})).toBeVisible();
      await page.evaluate(async patch=>{
        Reflect.set(window,"employeeReadPatch",patch);await Reflect.get(window,"refreshManager")();
      },patch);
    }
    if(shape==="valid")await expect(page.getByText("฿1,234",{exact:true})).toBeVisible();
    else {
      await expect(page.getByRole("alert")).toContainText("โหลดข้อมูล",{timeout:1500});
      if(stage==="refresh")await expect(page.getByText("฿1,234",{exact:true})).toBeVisible();
      await page.evaluate(()=>Reflect.set(window,"employeeReadPatch",{}));
      if(stage==="initial")await page.getByRole("button",{name:"โหลดอีกครั้ง",exact:true}).click();
      else await page.evaluate(async()=>{await Reflect.get(window,"refreshManager")();});
      await expect(page.getByText("฿1,234",{exact:true})).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
    }
  });
}

for(const stage of ["initial","refresh"])for(const shape of ["valid","null","users","row","name","pending","locations","permission","settings"]){
  test(`manager reads reject malformed data without losing a usable view — ${stage} ${shape}`,async({page})=>{
    const patch=shape==="users"?{users:{}}:shape==="row"?{users:[null]}
      :shape==="name"?{users:[{id:pendingWithdrawal.id,name:42}]}
      :shape==="pending"?{pendingTransactions:{}}:shape==="locations"?{paymentLocations:{}}
      :shape==="permission"?{permissions:{canManage:"true"}}:shape==="settings"?{settings:{workdayEndTime:"25:00"}}:{};
    const state={managerRead:shape==="null"?"null":undefined,managerPatch:patch};
    await page.addInitScript(state=>{Object.assign(window,state);},{wageScenario:"permission",...(stage==="initial"?state:{})});
    await open(page,"manager",0,390);
    if(stage==="refresh"){
      await expect(page.getByRole("row").filter({hasText:"สมชาย"})).toBeVisible();
      await page.evaluate(async state=>{
        Object.assign(window,state);
        await Reflect.get(window,"refreshManager")();
      },state);
    }
    if(shape==="valid")await expect(page.getByRole("row").filter({hasText:"สมชาย"})).toBeVisible();
    else {
      await expect(page.getByRole("alert")).toContainText("โหลดข้อมูล",{timeout:1500});
      if(stage==="refresh")await expect(page.getByRole("row").filter({hasText:"สมชาย"})).toBeVisible();
      else await expect(page.getByRole("button",{name:"โหลดอีกครั้ง",exact:true})).toBeVisible();
      await page.evaluate(()=>Object.assign(window,{managerRead:undefined,managerPatch:{}})&&true);
      if(stage==="initial")await page.getByRole("button",{name:"โหลดอีกครั้ง",exact:true}).click();
      else await page.evaluate(async()=>{await Reflect.get(window,"refreshManager")();});
      await expect(page.getByRole("row").filter({hasText:"สมชาย"})).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
    }
  });
}

for(const change of ["valid","empty","wrong","date","revoked","offline"]){
  test(`cutoff configuration confirms the requested time and current permission — ${change}`,async({page})=>{
    await page.addInitScript(state=>{Object.assign(window,state);},{wageScenario:"permission",
      configReceipt:change==="empty"?null:{success:true,settings:{pendingWorkdayEndTime:change==="wrong"?"18:00":"17:00",
        pendingEffectiveDate:change==="date"?"2026-02-30":"2026-12-23"}}});
    await open(page,"super_admin",0,390);
    await page.getByRole("button",{name:"ตั้งค่าเวลาสิ้นสุดวันทำงาน",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"ตั้งค่าเวลาสิ้นสุดวันทำงาน",exact:true});
    await dialog.getByLabel("เวลาใหม่").fill("17:00");
    const save=dialog.getByRole("button",{name:"บันทึกให้มีผลวันถัดไป"});
    if(change==="revoked"||change==="offline"){
      await page.evaluate(async state=>{
        Object.assign(window,state);
        window.dispatchEvent(new Event("payment-connectivity"));
        await Reflect.get(window,"refreshManager")();
      },{noConfig:change==="revoked",paymentOnline:change!=="offline"});
      await expect(save).toBeDisabled({timeout:1500});
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
      return;
    }
    await save.click();
    if(change==="valid")await expect(dialog).toHaveCount(0);
    else await expect(dialog.getByRole("alert")).toContainText("ไม่ทราบผล",{timeout:1500});
    expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([{
      action:"UPDATE_TIME_PAYROLL_CONFIG",payload:{workday_end_time:"17:00"}}]);
  });
}

for(const scenario of ["offline","stale","empty","unchanged"])test(`wage confirmation handles ${scenario}`,async({page})=>{
  page.setDefaultTimeout(4000);
  await page.addInitScript(kind=>Reflect.set(window,"wageScenario",kind),scenario);
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:/แก้ไขค่าแรงรายเดือนของ/}).click();
  await page.getByLabel("ค่าแรงเหมาจ่ายรายเดือน (บาท)").fill("12000");
  await page.getByRole("button",{name:"ยืนยัน",exact:true}).click();
  if(scenario==="unchanged"){
    await expect(page.getByRole("row").filter({hasText:"สมชาย"})).toContainText("12,000");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
    return;
  }
  const confirm=page.getByRole("button",{name:"ยืนยันแก้ค่าแรง",exact:true});
  await expect(confirm).toBeEnabled();
  if(scenario==="offline"){
    const connect=(value:boolean)=>page.evaluate(online=>{
      Reflect.set(window,"paymentOnline",online);
      window.dispatchEvent(new Event("payment-connectivity"));
    },value);
    await connect(false);
    await expect(confirm).toBeDisabled({timeout:1200});
    await expect(page.getByRole("button",{name:"ยกเลิก",exact:true})).toBeEnabled();
    await connect(true);
  }
  await confirm.click();
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([
    expect.objectContaining({daily_wage:"12000",monthly:true,expected_digest:"a".repeat(64)}),
  ]);
  if(scenario==="empty"){
    await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText("ยืนยัน",{timeout:1500});
  }else{
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("row").filter({hasText:"สมชาย"})).toContainText("12,000",{timeout:1500});
  }
});
test("adjustment explains extra deductions below the minimum and accepts the exact floor",async({page})=>{
  await page.addInitScript(() => { Object.assign(window,{showAdjustment:true}); });
  await open(page,"manager",500,390);
  const amount=page.getByRole("spinbutton",{name:/ยอดเบิกใหม่/});
  await amount.fill("200");
  await expect(amount).toHaveAttribute("aria-invalid","true");
  await expect(page.getByText("ยอดใหม่ต่ำกว่ายอดที่หักไว้แล้วจากสลิปที่ปิดหรือเงินพิเศษ")).toBeVisible();
  await amount.fill("300");
  await expect(amount).toHaveAttribute("aria-invalid","false");
});

for(const decision of [false,true]) test(`adjustment Unicode limit for ${decision?"approval":"request"}`,async({page})=>{
  await page.addInitScript(decide=>{Object.assign(window,{showAdjustment:!decide,showDecision:decide});},decision);
  await open(page,"manager",500,390);
  if(!decision) await page.getByRole("spinbutton",{name:/ยอดเบิกใหม่/}).fill("500");
  const text=page.getByRole("textbox",{name:decision?/หมายเหตุ/:/รายละเอียดเพิ่มเติม/});
  const submit=page.getByRole("button",{name:decision?"อนุมัติ":"ส่งคำขอ",exact:true});
  await text.fill("ก".repeat(501));
  await expect(submit).toBeDisabled({timeout:1500});
  const valid="ก".repeat(499)+"🙂";
  await text.fill(valid);
  await submit.click();
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([valid]);
});

const pendingSlip={id:"2b310000-0000-4000-8000-000000000002",month:"2025-02",status:"PENDING",
  created_at:"2025-03-01T01:00:00Z",gross_pay:500,total_deductions:0,net_pay:500,payment_revision:0,expense_location_id:null};

test("slip safety refreshes a conflicting delete without resending it",async({page})=>{
  await page.addInitScript(row=>{Object.assign(window,{showPayroll:true,payrollRows:[row],staleSlip:true});},pendingSlip);
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:"ลบสลิป",exact:true}).click();
  const dialog=page.getByRole("alertdialog");
  const confirm=dialog.getByRole("button",{name:"ยืนยันลบ"});
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("ข้อมูลสลิปเปลี่ยนแล้ว");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button",{name:"ยกเลิก",exact:true}).click();
  await expect(page.getByRole("button",{name:"ยกเลิกค่าใช้จ่าย",exact:true})).toBeVisible();
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toHaveLength(1);
});

for(const change of ["approved","revision","gone","failed","locked","cancelled","amount","location","unchanged"]){
  test(`slip safety checks a refreshed delete target — ${change}`,async({page})=>{
    await page.addInitScript(row=>{Object.assign(window,{showPayroll:true,payrollRows:[row]});},pendingSlip);
    await open(page,"manager",0,390);
    await page.getByRole("button",{name:"ลบสลิป",exact:true}).click();
    const confirm=page.getByRole("alertdialog").getByRole("button",{name:"ยืนยันลบ"});
    await expect(confirm).toBeEnabled();
    const patch=change==="approved"?{status:"APPROVED"}:change==="revision"?{payment_revision:1}:
      change==="locked"?{report_lock_no:"R1"}:change==="cancelled"?{cancelled_at:"2025-04-01T00:00:00Z"}:
      change==="amount"?{net_pay:501}:change==="location"?{expense_location_id:"2b310000-0000-4000-8000-000000000004"}:{};
    await page.evaluate(async state=>{
      Object.assign(window,state);
      await Reflect.get(window,"refreshSlips")();
    },{missingSlips:change==="failed",payrollRows:change==="gone"?[]:[{...pendingSlip,...patch}]});
    if(change==="unchanged"){
      await confirm.click();
      await expect(confirm).toHaveCount(0);
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([{slip_id:pendingSlip.id,
        expected:{month:"2025-02",status:"PENDING",net_pay:500,payment_revision:0,expense_location_id:null}}]);
    }else{
      await expect(confirm).toBeDisabled({timeout:1500});
      await expect(page.getByRole("alertdialog").getByRole("alert")).toBeVisible();
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
    }
  });
}

for(const create of [true,false]){
  test(`slip safety rejects a mismatched ${create?"creation":"deletion"} receipt`,async({page})=>{
    await page.addInitScript(row=>{Object.assign(window,{showPayroll:true,payrollRows:[row],previewNet:0,badSlipReceipt:true});},pendingSlip);
    await open(page,"manager",0,390);
    await page.getByRole("button",{name:create?"สร้างสลิปเงินเดือน":"ลบสลิป",exact:true}).click();
    const confirm=page.getByRole("button",{name:create?"ยืนยันสร้างสลิป":"ยืนยันลบ",exact:true});
    await confirm.click();
    await expect(page.getByRole("alert").filter({hasText:"กรุณาโหลดข้อมูลล่าสุด"})).toBeVisible({timeout:1500});
    await expect(confirm).toBeVisible();
    expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toHaveLength(1);
  });
}

test("slip safety blocks offline submissions and locks the month during preview",async({page})=>{
  await page.addInitScript(()=>{Object.assign(window,{showPayroll:true,previewNet:0,holdPreview:true});});
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:"สร้างสลิปเงินเดือน",exact:true}).click();
  const confirm=page.getByRole("button",{name:"ยืนยันสร้างสลิป",exact:true});
  for(const online of [false,true]){
    await page.evaluate(value=>{
      Reflect.set(window,"paymentOnline",value);
      window.dispatchEvent(new Event("payment-connectivity"));
    },online);
    await expect.soft(confirm).toBeEnabled({enabled:online,timeout:1500});
  }
  await confirm.click();
  await page.waitForFunction(()=>Reflect.get(window,"releasePreview"));
  await expect.soft(page.locator("#payroll-slip-month")).toBeDisabled({timeout:1500});
  await page.evaluate(()=>Reflect.get(window,"releasePreview")());
  await expect(confirm).toHaveCount(0);
});

test("slip safety requires matching payment details and retains the retry key",async({page})=>{
  await page.addInitScript(()=>{Object.assign(window,{showPayroll:true,previewNet:500,badPayout:true});});
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:"สร้างสลิปเงินเดือน",exact:true}).click();
  await page.getByRole("button",{name:"ยืนยันสร้างสลิป",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"เลือกวิธีจ่าย",exact:true});
  await dialog.getByText("จ่ายนอกระบบ",{exact:true}).click();
  const save=dialog.getByRole("button",{name:"สร้างและอนุมัติ"});
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("กรุณาโหลดข้อมูลล่าสุด");
  await page.evaluate(()=>Reflect.set(window,"badPayout",false));
  await save.click();
  await expect(dialog).toHaveCount(0);
  const commands=await page.evaluate(()=>Reflect.get(window,"commands"));
  expect(commands).toHaveLength(2);
  expect(commands[0].payment.requestId).toBeTruthy();
  expect(commands[1]).toEqual(commands[0]);
});

test("slip safety allows recovery after a null history row",async({page})=>{
  await page.addInitScript(()=>{Object.assign(window,{showPayroll:true,payrollRows:[null]});});
  await open(page,"manager",0,390);
  await page.evaluate(()=>Reflect.set(window,"payrollRows",[]));
  await page.getByRole("button",{name:"โหลดอีกครั้ง"}).click();
  await expect(page.getByText("ไม่มีประวัติการทำสลิปเงินเดือน")).toBeVisible();
});

test("missing slip history shows a retry instead of an empty list",async({page})=>{
  await page.addInitScript(()=>{Object.assign(window,{showPayroll:true,missingSlips:true});});
  await open(page,"manager",0,390);
  await expect(page.getByText("โหลดสลิปเงินเดือนไม่สำเร็จ",{exact:true})).toBeVisible({timeout:2000});
  await expect(page.getByText("ไม่มีประวัติการทำสลิปเงินเดือน")).toHaveCount(0);
  await page.evaluate(()=>{Object.assign(window,{missingSlips:false});});
  await page.getByRole("button",{name:"โหลดอีกครั้ง"}).click();
  await expect(page.getByText("ไม่มีประวัติการทำสลิปเงินเดือน")).toBeVisible();
});

test("payroll dialog never submits a null preview as zero",async({page})=>{
  await page.addInitScript(()=>{Object.assign(window,{showPayroll:true,previewNet:null});});
  await open(page,"manager",0,390);
  await page.getByRole("button",{name:"สร้างสลิปเงินเดือน",exact:true}).click();
  const confirm=page.getByRole("button",{name:"ยืนยันสร้างสลิป",exact:true});
  await confirm.click();
  await expect(page.getByText("ตรวจยอดสลิปไม่สำเร็จ",{exact:true})).toBeVisible({timeout:2000});
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
  await page.evaluate(()=>{Object.assign(window,{previewNet:0});});
  await confirm.click();
  await expect(confirm).toHaveCount(0);
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{expected_net_pay:0}]);
});

test("debt dialog blocks fractional satang before saving the exact amount",async({page})=>{
  await page.addInitScript(() => { Object.assign(window,{showDebt:true}); });
  await open(page,"manager",0,390);
  const amount=page.getByLabel("ยอดเงิน (บาท)",{exact:true});
  const save=page.getByRole("button",{name:"บันทึก",exact:true});
  await amount.fill("10.129");
  await expect(save).toBeDisabled();
  await expect(page.getByText(/กรอกยอดอย่างน้อย 0.01 บาท/)).toBeVisible();
  await amount.fill("10.12");
  await save.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toMatchObject([{amount:10.12}]);
});

test("employee and manager see satang on balances and debt history",async({page})=>{
  await page.addInitScript(() => { Object.assign(window,{showHistory:true}); });
  await open(page,"manager",500,390);
  await expect(page.getByText("฿0.49",{exact:true})).toHaveCount(2);
  await expect(page.getByRole("row").filter({hasText:"สมชาย"})).toContainText("฿0.49");
  await expect(page.getByRole("button",{name:/ปฏิทินวันทำงานของ สมชาย มีรายการรออนุมัติ 2 รายการ/})).toBeVisible();
  await expect(page.getByRole("button",{name:/สลิปเงินเดือนของ สมชาย มีงานค้าง 1 รายการ/})).toBeVisible();
  await expect(page.getByText("฿0.01",{exact:true})).toBeVisible();
  const history=page.getByRole("listitem").filter({hasText:"สร้างหนี้สิน"});
  await expect(history).toContainText("฿500.49");
  await expect(history).toContainText("หักแล้ว ฿100.25");
  await expect(history).toContainText("หักแล้ว ฿300 ในเดือน");
  await expect(page.getByText("เบิกเงิน ฿300.75",{exact:true})).toBeVisible();
});

for(const change of ["balance","payment","lock","newer","revision","change"]) test(`refresh invalidates an open extra confirmation on ${change}`,async({page})=>{
  await open(page,"manager",500,390);
  const deleting=["lock","newer","revision"].includes(change);
  if(deleting) {
    await page.getByRole("button",{name:"ลบเงินพิเศษ"}).first().click();
  } else if(change==="change") {
    await page.evaluate(()=>Reflect.get(window,"refreshExtras")("paid"));
    await page.getByRole("button",{name:"เปลี่ยนวิธีจ่าย",exact:true}).first().click();
    await page.getByText("จ่ายนอกระบบ",{exact:true}).last().click();
  } else {
    await page.getByRole("button",{name:"เงินพิเศษ",exact:true}).click();
    await page.getByLabel("เงินพิเศษ (บาท)").fill(change==="balance"?"200":"600");
    if(change==="payment"){
      await page.getByRole("button",{name:"เลือกวิธีจ่าย"}).click();
      await page.getByText("จ่ายนอกระบบ",{exact:true}).click();
    }
  }
  const label=deleting?"ยืนยันลบ":change==="payment"?"สร้างและอนุมัติ":change==="change"?"บันทึก":"ยืนยันและอนุมัติเงินพิเศษ";
  const submit=page.getByRole("button",{name:label,exact:true});
  await expect(submit).toBeEnabled();
  await page.evaluate(()=>Reflect.get(window,"refreshExtras")("same"));
  await expect(submit).toBeEnabled();
  await page.evaluate(kind=>Reflect.get(window,"refreshExtras")(kind),change==="payment"?"balance":change==="change"?"revision":change);
  await expect(page.getByRole("alert")).toContainText("กรุณาตรวจ", {timeout:1500});
  await expect(submit).toHaveCount(0);
  const commands=await page.evaluate(()=>Reflect.get(window,"commands"));
  expect(commands.map((row:{operation:string})=>row.operation)).toEqual(deleting?["preview_delete"]:[]);
});

for(const [operation,body] of [
  ["create","null"],["create","<html>Gateway failure</html>"],
  ["create",JSON.stringify({result:{status:"approved",id:"2b310000-0000-4000-8000-000000000001",deducted:199,net:1}})],
  ["preview_delete",JSON.stringify({result:{}})],
  ["delete",JSON.stringify({result:{status:"deleted",id:"2b310000-0000-4000-8000-000000000099",after:200}})],
] as const)test(`extra ${operation} rejects incomplete receipt ${body.slice(0,25)} and can retry`,async({page})=>{
  await open(page,"manager",500,390);
  await page.evaluate(extraFailure=>Reflect.set(window,"extraFailure",extraFailure),{operation,body,status:200});
  const preview=page.getByRole("button",{name:"ลบเงินพิเศษ",exact:true}).first();
  if(operation==="create"){
    await page.getByRole("button",{name:"เงินพิเศษ",exact:true}).click();
    await page.getByLabel("เงินพิเศษ (บาท)").fill("200");
  }else if(operation==="delete")await preview.click();
  const submit=operation==="preview_delete"?preview:page.getByRole("button",{
    name:operation==="create"?"ยืนยันและอนุมัติเงินพิเศษ":"ยืนยันลบ",exact:true});
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("ยังยืนยัน",{timeout:1500});
  if(operation==="preview_delete")await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await submit.click();
  if(operation==="preview_delete")await expect(page.getByRole("alertdialog")).toBeVisible();
  else await expect(page.getByRole("dialog").or(page.getByRole("alertdialog"))).toHaveCount(0);
  const commands=await page.evaluate(()=>Reflect.get(window,"commands"));
  expect(commands.at(-1)).toEqual(commands.at(-2));
});

for(const [status,body] of [[403,"<html>Forbidden</html>"],[401,""],[409,JSON.stringify({
  code:"PAYMENT_REQUEST_CHANGED",error:"กรุณาตรวจข้อมูลล่าสุด",
})]] as const)test(`extra closes an invalidated draft on ${status}`,async({page})=>{
  await open(page,"manager",500,390);
  await page.evaluate(extraFailure=>Reflect.set(window,"extraFailure",extraFailure),{operation:"create",status,body});
  await page.getByRole("button",{name:"เงินพิเศษ",exact:true}).click();
  await page.getByLabel("เงินพิเศษ (บาท)").fill("200");
  await page.getByRole("button",{name:"ยืนยันและอนุมัติเงินพิเศษ"}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0,{timeout:1500});
  await expect(page.getByRole("alert")).toContainText("กรุณาตรวจ");
  expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toHaveLength(1);
});

test("extra payment change checks the channel before accepting a matching net amount",async({page})=>{
  await open(page,"manager",500,390);
  await page.evaluate(()=>Reflect.get(window,"refreshExtras")("paid"));
  await page.getByRole("button",{name:"เปลี่ยนวิธีจ่าย",exact:true}).first().click();
  await page.getByText("จ่ายนอกระบบ",{exact:true}).last().click();
  const submit=page.getByRole("button",{name:"บันทึก",exact:true});
  for(const valid of [false,true]){
    const payment={contractVersion:1,channel:valid?"outside_system":"branch_and_transfer",expectedSourceAmount:100,
      transferAmount:0,branchPaidAmount:valid?0:100,expenseLocationId:valid?null:"2b310000-0000-4000-8000-000000000003"};
    await page.evaluate(body=>Reflect.set(window,"extraFailure",{status:200,body}),
      JSON.stringify({success:true,result:{status:"updated",payment}}));
    await submit.click();
    if(!valid)await expect(page.getByRole("alert")).toContainText("ยังยืนยัน");
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const commands=await page.evaluate(()=>Reflect.get(window,"commands"));
  expect(commands).toHaveLength(2);
  expect(commands[1]).toEqual(commands[0]);
});

test("extra payout retry after disconnect preserves the original request and payment",async({page})=>{
  await open(page,"manager",500,390);
  await page.evaluate(()=>Reflect.set(window,"disconnectOnce",true));
  await page.getByRole("button",{name:"เงินพิเศษ",exact:true}).click();
  await page.getByLabel("เงินพิเศษ (บาท)").fill("700");
  await page.getByRole("button",{name:"เลือกวิธีจ่าย"}).click();
  await page.getByText("จ่ายนอกระบบ",{exact:true}).click();
  const submit=page.getByRole("button",{name:"สร้างและอนุมัติ"});
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("ยังยืนยัน");
  await submit.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const commands=await page.evaluate(()=>Reflect.get(window,"commands"));
  expect(commands).toHaveLength(2);
  expect(commands[0].payment.requestId).toBe(commands[0].requestId);
  expect(commands[1]).toEqual(commands[0]);
});

test("retry of an unconfirmed satang deduction uses the same request ID",async({page})=>{
  await page.addInitScript(() => { Object.assign(window,{unconfirmed:true}); });
  await open(page,"manager",0.49,390);
  await page.getByRole("button",{name:"เงินพิเศษ",exact:true}).click();
  await page.getByLabel("เงินพิเศษ (บาท)").fill("0.48");
  await expect(page.getByText("หักยอดค้าง ฿0.48 · คงค้าง ฿0.01")).toBeVisible();
  const submit=page.getByRole("button",{name:"ยืนยันและอนุมัติเงินพิเศษ"});
  await submit.click();
  await expect(page.getByText("ยังยืนยันรายการไม่ได้")).toBeVisible();
  await submit.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const commands=await page.evaluate(()=>Reflect.get(window,"commands"));
  expect(commands).toHaveLength(2);
  expect(commands[0]).toMatchObject({amount:0.48,requestId:expect.any(String),payment:null});
  expect(commands[1]).toEqual(commands[0]);
});

test("deductions stay with their debt or withdrawal in source order",async({page})=>{
  await page.addInitScript(() => { Object.assign(window,{showHistory:true}); });
  await open(page,"manager",500,390);
  const rows=page.getByRole("listitem");
  await expect(rows.filter({hasText:"สร้างหนี้สิน"}).getByText("หักแล้ว")).toHaveText([/2026-02/,/2026-01/]);
  await expect(rows.filter({hasText:"เบิกเงิน"}).getByText("หักแล้ว")).toHaveText([/2026-03/]);
});
for(const [role,width] of [["manager",390],["super_admin",1280]] as const) {
  for(const [debt,amount,label] of [[0,300,"จ่ายเต็มจำนวน"],[500,800,"หักครบและมีเงินจ่าย"],
    [500,500,"หักครบพอดี"],[500,300,"หักได้บางส่วน"]] as const) {
    test(`${role} reviews ${label} at ${width}px`,async({page})=>{
      await open(page,role,debt,width);
      const add=page.getByRole("button",{name:"เงินพิเศษ",exact:true});
      await add.focus();
      await page.keyboard.press("Enter");
      const input=page.getByLabel("เงินพิเศษ (บาท)");
      await input.fill("0");
      await expect(page.getByRole("button",{name:"เลือกวิธีจ่าย"})).toBeDisabled();
      await input.fill("800");
      await page.getByRole("button",{name:"เลือกวิธีจ่าย"}).click();
      await page.getByText("จ่ายนอกระบบ",{exact:true}).click();
      await page.keyboard.press("Escape");
      await input.fill(String(amount));
      await expect(page.getByText(label,{exact:false})).toBeVisible();
      await expect(page.getByRole("radio")).toHaveCount(0);
      expect(await page.evaluate(()=>Reflect.get(window,"commands"))).toEqual([]);
      if(amount>debt){
        await page.getByRole("button",{name:"เลือกวิธีจ่าย"}).click();
        await expect(page.getByRole("radio",{checked:true})).toHaveCount(0);
        await page.getByText("จ่ายนอกระบบ",{exact:true}).click();
        await page.getByRole("button",{name:"สร้างและอนุมัติ"}).click();
      } else await page.getByRole("button",{name:"ยืนยันและอนุมัติเงินพิเศษ"}).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const commands=await page.evaluate(()=>Reflect.get(window,"commands"));
      expect(commands).toHaveLength(1);
      expect(commands[0]).toMatchObject({amount,operation:"create",requestId:expect.any(String),
        payment:amount>debt?{expectedSourceAmount:amount-debt,channel:"outside_system"}:null});
    });
  }
  test(`${role} can only undo newest and switch wage basis`,async({page})=>{
    await open(page,role,500,width);
    const buttons=page.getByRole("button",{name:"ลบเงินพิเศษ"});
    await expect(buttons.last()).toBeDisabled();
    await buttons.first().click();
    await expect(page.getByText(/ยอดค้างหลังลบ.*200/)).toBeVisible();
    await page.getByRole("button",{name:"ยืนยันลบ"}).click();
    await expect(buttons).toHaveCount(1);
    await expect(buttons.first()).toBeEnabled();
    const edit=page.getByRole("button",{name:/แก้ไขค่าแรงรายเดือนของ/});
    await edit.click();
    await expect(page.getByLabel("ค่าแรงเหมาจ่ายรายเดือน (บาท)")).toHaveValue("10000");
    await page.getByLabel("ประเภทค่าแรง").selectOption("day");
    await page.getByLabel("ค่าแรงรายวัน (บาท)").fill("350.1234");
    await page.getByRole("button",{name:"ยืนยัน",exact:true}).click();
    expect(await page.evaluate(()=>Reflect.get(window,"wage"))).toEqual(["350.1234",false]);
    await expect(edit).toBeFocused();
  });
}
for(const role of ["user","admin"]) test(`${role} has read-only history`,async({page})=>{
  await open(page,role,500,390);
  await expect(page.getByRole("button",{name:/เงินพิเศษ|แก้ไขค่าแรง/})).toHaveCount(0);
});
test("stale zero payout requires review",async({page})=>{
  await open(page,"manager",500,390);
  await page.evaluate(()=>Reflect.set(window,"stale",true));
  await page.getByRole("button",{name:"เงินพิเศษ",exact:true}).click();
  await page.getByLabel("เงินพิเศษ (บาท)").fill("200");
  await page.getByRole("button",{name:"ยืนยันและอนุมัติเงินพิเศษ"}).click();
  await expect(page.getByRole("alert")).toContainText("กรุณาตรวจยอดใหม่");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

for(const width of [390,1280]) test(`slip list and monthly and historical daily PDF at ${width}px`,async({page})=>{
  await page.route("http://localhost:7777/fonts/**",route=>route.fulfill({
    path:path.join(process.cwd(),"public","fonts",path.basename(route.request().url())),contentType:"font/ttf",
  }));
  await open(page,"manager",0,width);
  await page.getByRole("button",{name:"ดูสลิป"}).click();
  expect(await page.evaluate(()=>Reflect.get(window,"slip"))).toBe("test-payroll");
  for(const monthly of [true,false]){
    const pdf=await page.evaluate(basis=>Reflect.get(window,"makePdf")(basis),monthly);
    expect(pdf.prefix).toBe("%PDF");
    expect(pdf.size).toBeGreaterThan(1000);
    expect(pdf.rows.at(-1)).toMatchObject({label:monthly?"ค่าแรงต่อเดือน":"ค่าแรงต่อวัน",
      value:expect.stringContaining(monthly?"10,000":"350")});
  }
});
