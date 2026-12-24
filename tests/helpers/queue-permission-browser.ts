import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";

// Freeze the released reader to test an old tab receiving the new rejection contract.
const releasedReader = "740634a9:src/lib/rubber-bills/central-sync.ts";
export async function queuePermissionBrowser() {
  const dir = mkdtempSync(join(tmpdir(), "lanflow-queue-permission-"));
  const loader = join(dir, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const old = join(dir, "old.ts");
  let previous: string;
  try { previous = execFileSync("git", ["show", releasedReader], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }); }
  catch {
    // Shallow CI checkouts lack historical objects. Reconstruct the previous dispatcher
    // by omitting only the newly added rejection handler; retain every queue safeguard.
    const current = readFileSync("src/lib/rubber-bills/central-sync.ts", "utf8");
    previous = current.replace(/          if \(!event.centralAccepted && response.status === 403[\s\S]*?(?=          const matchesRejection)/, "");
    if (previous === current) throw new Error("Previous queue dispatcher fixture no longer matches");
  }
  writeFileSync(old, previous.replaceAll('from "./', 'from "@/lib/rubber-bills/'));
  const unused = join(dir, "unused.ts");
  writeFileSync(unused, "export const syncPendingIncomeExpense=()=>{};export const runIncomeExpenseBackground=()=>{};");
  const entry = (reader: string) => `import {createRoot} from 'react-dom/client';import {useEffect,useState} from 'react';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {runRubberCentralQueue} from '${reader}';import {usePerRecordSyncRetry} from '@/hooks/usePerRecordSyncRetry';
    import {enqueueSyncEvent,getPendingEvents,updateSyncEvent} from '@/lib/idb-queue';
    import {rubberBillFromSyncEvent} from '@/lib/rubber-bills/local-feed';import {RubberBillsTable} from '@/components/rubber-bills/RubberBillsTable';
    const owner='ad000000-0000-4000-8000-000000000001',branch='ad000000-0000-4000-8000-000000000002';
    const client=new QueryClient();const partition={entity:'rubber_bills',ownerUserId:owner,locationId:branch};
    function App(){const [bills,setBills]=useState([]),[message,setMessage]=useState('');const retry=usePerRecordSyncRetry(branch,owner);
      const refresh=async()=>{const events=await getPendingEvents(partition);setBills(events.map(e=>rubberBillFromSyncEvent(e,owner)));window.savedEvents=events;};
      useEffect(()=>{(async()=>{let events=await getPendingEvents(partition);if(!events.length){const commandId=crypto.randomUUID();
        await enqueueSyncEvent({...partition,id:'permission-browser',status:'pending',operation:'create',timestamp:1,
          payload:{centralQueue:true,background:true,contractVersion:2,actorUserId:owner,locationId:branch,commandId,idempotencyKey:commandId,
            clientTempId:'permission-browser',operation:'create',expectedCommandGeneration:0,expectedQueueVersion:0,expectedRevisionNo:0,
            customerName:'Permission fixture',localBillNo:'L-PERMISSION',items:[]}});}
        else for(const e of events) if(e.status==='pending') await updateSyncEvent({...e,nextAttemptAt:0});
        await runRubberCentralQueue(client,owner);await refresh();})().catch(e=>setMessage(e.message));},[]);
      const noop=()=>{};return <><p role='status'>{message}</p><RubberBillsTable bills={bills} page={1} pageSize={10}
        onPageChange={noop} onView={noop} onEdit={noop} onDelete={noop} onPrint={noop} onDiscardLocal={noop} onOpenOcrSourceImage={noop}
        retryDisabled={retry.isRetrying} discardDisabled={false} onRetry={async bill=>{setMessage('');try{await retry.retrySyncEvent({entity:'rubber_bills',id:bill.clientTempId});}catch(e){setMessage(e.message);}await refresh();}}/></>;}
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><App/></QueryClientProvider>);`;
  writeFileSync(join(dir, "current.tsx"), entry("@/lib/rubber-bills/central-sync"));
  writeFileSync(join(dir, "released.tsx"), entry(old.replaceAll("\\", "/")));
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode: "development", devtool: false,
      entry: { current: join(dir, "current.tsx"), released: join(dir, "released.tsx") },
      output: { path: dir, filename: "[name].js", publicPath: "https://queue-permission.test/assets/" },
      resolve: { extensions: [".tsx", ".ts", ".js"], modules: [resolve("node_modules")], alias: {
        "@/hooks/useIncomeExpense": unused, "@/lib/income-expense/background-sync": unused, "@": resolve("src"),
      } }, module: { rules: [{ test: /\.tsx?$/, use: loader }] } });
    if (!compiler) return reject(new Error("No browser compiler"));
    compiler.run((error, stats) => compiler.close(() => error || stats?.hasErrors()
      ? reject(error ?? new Error(stats?.toString({ all: false, errors: true }))) : accept()));
  });
  const chunks = new Map<string, string>();
  for (const name of readdirSync(dir).filter(name => name.endsWith(".js"))) chunks.set(`/assets/${name}`, readFileSync(join(dir, name), "utf8"));
  return chunks;
}
