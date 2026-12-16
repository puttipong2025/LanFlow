import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import webpack from "webpack";

/** Real queue components, sharing hooks, receipt renderers and local settings. No API mocks or writes. */
export async function buildLaoReceiptUi() {
  const directory = mkdtempSync(join(tmpdir(), "lanflow-lao-pdf-ui-"));
  const loader = join(directory, "loader.cjs");
  writeFileSync(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  const entry = join(directory, "entry.tsx");
  writeFileSync(entry, `
    import {createRoot} from 'react-dom/client';import {useState} from 'react';
    import {Toaster} from 'sonner';
    import {CustomWeighingQueueModal} from '@/components/rubber-bills/CustomWeighingQueueModal';
    import {WeighingQueueModal} from '@/components/rubber-bills/WeighingQueueModal';
    import {WeighingAppointmentModal} from '@/components/rubber-bills/WeighingAppointmentModal';
    import {SharePdfWaitingModal} from '@/components/shared/SharePdfWaitingModal';
    import {usePurchasePdfShare} from '@/hooks/usePurchasePdfShare';
    import {purchaseReceiptLanguage} from '@/lib/receipt-language';
    import {rememberKipSettings,latestKipSettings} from '@/lib/currency/settings-cache';
    import {renderRubberBillReceiptHtml} from '@/components/rubber-bills/bill-display';
    import {laoBillModel} from '${resolve("tests/lao-receipt.fixture.ts").replaceAll("\\", "/")}';
    function Bill({getPdfLanguage}){const share=usePurchasePdfShare();const [error,setError]=useState('');
      return <><button onClick={()=>share.sharePdfOnly(()=>({html:renderRubberBillReceiptHtml(laoBillModel,{language:getPdfLanguage()}),filename:'bill.pdf'}),()=>true).catch(e=>setError(e.message))}>สร้างบิล PDF</button>
      {share.canRetry&&<button onClick={()=>share.retryShare()}>แชร์ไฟล์เดิม</button>}{error&&<p role="alert">{error}</p>}
      <SharePdfWaitingModal open={share.waiting} onCancel={share.cancel}/></>;}
    function App(){const [scope,setScope]=useState({owner:'owner',id:'one'});const [kind,setKind]=useState('');
      const getPdfLanguage=()=>purchaseReceiptLanguage(scope.owner,{id:scope.id,kipSettings:{visible:false,rate:600,revision:0}});
      window.changeLaoScope=(id,owner='owner')=>setScope({id,owner});window.setLaoKip=visible=>rememberKipSettings(scope.owner,scope.id,{visible,rate:600,revision:(latestKipSettings(scope.owner,scope.id)?.revision??0)+1});
      const props={getPdfLanguage,onClose:()=>setKind('')};return <><nav><button onClick={()=>setKind('bill')}>เปิดบิล</button><button onClick={()=>setKind('queue')}>เปิดคิว</button><button onClick={()=>setKind('custom')}>เปิดคิวกำหนดเอง</button><button onClick={()=>setKind('appointment')}>เปิดบัตรนัด</button></nav>
      <main key={scope.owner+':'+scope.id}>{kind==='bill'&&<Bill getPdfLanguage={getPdfLanguage}/>}
      {kind==='custom'&&<CustomWeighingQueueModal {...props}/>}
      {kind==='appointment'&&<WeighingAppointmentModal {...props} locationId={scope.id}/>}
      {kind==='queue'&&<WeighingQueueModal {...props} deviceId="test-device" locationId={scope.id} locationName="สาขาตัวอย่าง" liveCustomers={[]} liveCustomersLoaded={false}/>}</main><Toaster/></>;}
    createRoot(document.getElementById('root')).render(<App/>);
  `);
  await new Promise<void>((accept, reject) => {
    const compiler = webpack({ mode:"development", devtool:false, entry,
      plugins:[new webpack.optimize.LimitChunkCountPlugin({maxChunks:1})],
      output:{path:directory,filename:"bundle.js"},
      resolve:{extensions:[".tsx",".ts",".js"],modules:[resolve("node_modules")],alias:{"@":resolve("src")}},
      module:{rules:[{test:/\.tsx?$/,use:loader}]},
    });
    if (!compiler) return reject(new Error("Browser compiler unavailable"));
    compiler.run((error,stats)=>compiler.close(()=>error||stats?.hasErrors()
      ?reject(error??new Error(stats?.toString({all:false,errors:true}))):accept()));
  });
  return readFileSync(join(directory,"bundle.js"),"utf8");
}
