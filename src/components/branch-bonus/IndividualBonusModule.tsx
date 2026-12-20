"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { AlertDialog } from "@/components/shared/AlertDialog";
import { ApiResponseError } from "@/lib/auth-fetch";
import { cn } from "@/lib/cn";
import { canManageSystemFeatures } from "@/lib/permissions";
import { BONUS_LEAVE_EVENT } from "@/lib/branch-bonus/navigation";
import { individualBranch, parseIndividualBonus } from "@/lib/branch-bonus/individual-input";
import { pendingIndividualBonus, readIndividualBonus, readIndividualDraft, saveIndividualDraft, saveIndividualIntent, writeIndividualBonus } from "@/lib/branch-bonus/individual-client";
import type { Profile } from "@/types";
import type { IndividualBonusContext, IndividualBonusInput, IndividualBonusIntent, IndividualBonusPreview, IndividualBonusRow } from "@/types/individual-bonus";
import { IndividualBonusCalendar } from "./IndividualBonusCalendar";
import { IndividualBonusSettings } from "./IndividualBonusSettings";
import { IndividualBonusReview } from "./IndividualBonusReview";
import { bonusNumber, primaryButton, secondaryButton } from "./bonus-display";

const empty: IndividualBonusInput = { profileId: "", days: [], branches: [] };
const steps = ["เลือกวันและสาขา", "ตั้งค่ารายสาขา", "ตรวจยอดและยืนยัน"];
export function IndividualBonusModule({ profile, online, onOpenSource }: {
  profile: Profile; online: boolean; onOpenSource?: (id: string, locationId: string, product?: "rubber" | "cassava" | "dried_cassava") => void;
}) {
  const [initial] = useState(() => ({ pending: pendingIndividualBonus(profile.id), draft: readIndividualDraft(profile.id) }));
  const [input, setInput] = useState<IndividualBonusInput>(initial.pending?.input ?? initial.draft ?? empty);
  const [pending, setPending] = useState<IndividualBonusIntent | null>(initial.pending);
  const [mode, setMode] = useState<"list" | "create" | "detail">(initial.pending || initial.draft ? "create" : "list");
  const [month, setMonth] = useState(() => (initial.pending?.input ?? initial.draft)?.days[0]?.date.slice(0, 7) ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit" }).format(new Date()).replace("/", "-"));
  const [location, setLocation] = useState("");
  const [context, setContext] = useState<IndividualBonusContext | null>(null);
  const [page, setPage] = useState<{ rows: IndividualBonusRow[]; hasMore: boolean }>({ rows: [], hasMore: false });
  const [result, setResult] = useState<IndividualBonusPreview | null>(null);
  const [previewKey, setPreviewKey] = useState("");
  const [step, setStep] = useState(1), [loading, setLoading] = useState(true), [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null), [deletion, setDeletion] = useState<IndividualBonusRow | IndividualBonusPreview | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [leave, setLeave] = useState<(() => void) | null>(null), [reload, setReload] = useState(0);
  const flight = useRef(false), state = useRef({ input, mode, pending, working });
  const listController = useRef<AbortController | null>(null);
  state.current = { input, mode, pending, working };
  const manager = canManageSystemFeatures(profile), busy = working || loading;
  const key = JSON.stringify(parseIndividualBonus(input));
  const displayedError = error ?? contextError ?? (mode === "list" ? listError : null);

  useEffect(() => {
    if (!online || !manager) { setLoading(false); return; }
    const controller = new AbortController(); setLoading(true);
    void readIndividualBonus<IndividualBonusContext>({ view: "context", ...(input.profileId ? { profileId: input.profileId } : {}), month }, controller.signal)
      .then(data => { if (!controller.signal.aborted) { setContext(data); setContextError(null); setLocation(old => old || data.locations[0]?.id || ""); } })
      .catch(e => { if (!controller.signal.aborted) { setContext(null); setContextError(e instanceof Error ? e.message : "โหลดปฏิทินไม่สำเร็จ"); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [online, manager, input.profileId, month, reload]);
  useEffect(() => {
    if (!online || !manager || mode !== "list") return;
    const controller = new AbortController();
    listController.current = controller;
    void readIndividualBonus<typeof page>({ view: "list" }, controller.signal).then(data => { if (!controller.signal.aborted) { setPage(data); setListError(null); } })
      .catch(e => { if (!controller.signal.aborted) setListError(e instanceof Error ? e.message : "โหลดผลโบนัสไม่สำเร็จ"); });
    return () => controller.abort();
  }, [online, manager, mode, reload]);
  useEffect(() => {
    const handler = (event: Event) => {
      const current = state.current;
      if (current.mode !== "create" || (!current.input.days.length && !current.pending)) return;
      event.preventDefault();
      if (!current.working) setLeave(() => (event as CustomEvent<{ proceed: () => void }>).detail.proceed);
    };
    const unload = (event: BeforeUnloadEvent) => { if (state.current.mode === "create" && state.current.input.days.length) event.preventDefault(); };
    window.addEventListener(BONUS_LEAVE_EVENT, handler); window.addEventListener("beforeunload", unload);
    return () => { window.removeEventListener(BONUS_LEAVE_EVENT, handler); window.removeEventListener("beforeunload", unload); };
  }, []);

  function edit(next: IndividualBonusInput) { setInput(next); setResult(null); setPreviewKey(""); setError(null); }
  async function run(action: () => Promise<void>, reportError: (message: string | null) => void = setError) {
    if (flight.current) return;
    flight.current = true; setWorking(true); reportError(null);
    try { await action(); } catch (e) { reportError(e instanceof Error ? e.message : "ทำรายการไม่สำเร็จ"); }
    finally { flight.current = false; setWorking(false); }
  }
  async function loadMore() {
    const last = page.rows.at(-1);
    const signal = listController.current?.signal;
    if (!page.hasMore || !last || !signal || signal.aborted) return;
    await run(async () => {
      try {
        const more = await readIndividualBonus<typeof page>({ view: "list", before: last.createdAt, beforeId: last.id }, signal);
        if (!signal.aborted) setPage(current => current === page
          ? { ...more, rows: [...current.rows, ...more.rows] } : current);
      } catch (cause) {
        if (!signal.aborted) throw cause;
      }
    }, setListError);
  }
  async function preview() {
    const canonical = parseIndividualBonus(input);
    if (!canonical) { setError("ตรวจวัน สาขา อัตรา เป้าด้านที่ใช้ต้องมากกว่า 0 และสัดส่วนรวม 100%"); return; }
    await run(async () => {
      const data = await writeIndividualBonus<IndividualBonusPreview>({ action: "previewIndividual", input: canonical });
      setResult(data); setPreviewKey(JSON.stringify(canonical)); setStep(3);
    });
  }
  async function confirm() {
    await run(async () => {
      let intent = pending;
      if (!intent) {
        if (!result?.canConfirm || previewKey !== key) throw new Error("กรุณาคำนวณและตรวจยอดใหม่ก่อนยืนยัน");
        intent = { id: crypto.randomUUID(), expected: result.fingerprint, input: result.input };
      }
      await saveIndividualIntent(profile.id, intent); setPending(intent);
      try {
        const saved = await writeIndividualBonus<IndividualBonusPreview>({ action: "confirmIndividual", ...intent });
        setResult(saved); setMode("detail"); setInput(empty); setReload(n => n + 1);
        await saveIndividualIntent(profile.id, null, intent.id); saveIndividualDraft(profile.id, null);
        setPending(null);
      } catch (e) {
        if (e instanceof ApiResponseError && (e.status === 400 || e.status === 409)) {
          await saveIndividualIntent(profile.id, null, intent.id); setPending(null); setResult(null); setPreviewKey(""); setStep(1); setReload(n => n + 1);
        }
        throw e;
      }
    });
  }
  function selectDays(dates: string[], branch: string) {
    const days = input.days.filter(d => !dates.includes(d.date));
    if (branch) days.push(...dates.map(date => ({ date, locationId: branch })));
    const ids = [...new Set(days.map(d => d.locationId))];
    edit({ ...input, days: days.sort((a, b) => a.date.localeCompare(b.date)), branches: ids.map(id => input.branches.find(b => b.locationId === id) ?? individualBranch(id)) });
  }
  if (!manager) return <p role="alert" className="text-pretty">ไม่มีสิทธิ์จัดการโบนัส</p>;
  if (!online) return <p role="status" className="text-pretty">โบนัสใช้ได้เมื่อออนไลน์ กรุณาเชื่อมต่อแล้วเปิดใหม่</p>;
  return <section aria-label="โบนัสรายบุคคล" className="space-y-5 text-ink">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-balance text-2xl font-bold">โบนัสรายบุคคล</h2><p className="mt-1 text-pretty text-sm text-ink/65">คำนวณจากวันที่เลือกและน้ำหนักรับซื้อ แยกอัตราและเกณฑ์แต่ละสาขา</p></div>
      {mode === "list" ? <button type="button" className={primaryButton} disabled={busy} onClick={() => { setMode("create"); setStep(1); setResult(null); }}>สร้างโบนัส</button>
        : <button type="button" className={secondaryButton} disabled={working} onClick={() => {
          if (mode === "create" && input.days.length) setLeave(() => () => { if (!pending) { edit(empty); saveIndividualDraft(profile.id, null); } setMode("list"); });
          else setMode("list");
        }}>กลับรายการโบนัส</button>}
    </header>
    {displayedError && <div role="alert" className="space-y-2 rounded-lg bg-sand p-3 text-sm text-clay"><p className="text-pretty">{displayedError}</p><button type="button" className={secondaryButton} disabled={working} onClick={() => setReload(n => n + 1)}>โหลดข้อมูลใหม่</button></div>}
    {loading && <div role="status" className="rounded-xl border border-black/10 bg-white p-5"><div aria-hidden="true" className="h-20 rounded-lg bg-mint/50" /><p className="mt-3 text-pretty text-sm">กำลังโหลดข้อมูลโบนัส…</p></div>}
    {pending && <div className="space-y-3 rounded-lg bg-sand p-4"><p className="text-pretty">{mode === "detail" && result?.id === pending.id ? "บันทึกโบนัสสำเร็จแล้ว กรุณาตรวจคำขอเดิมอีกครั้งเพื่อจบรายการ" : "มีคำขอยืนยันที่ยังไม่ทราบผล ตรวจคำขอเดิมก่อนสร้างรายการอื่น"}</p><button type="button" disabled={working} className={primaryButton} onClick={() => void confirm()}>ตรวจผลคำขอเดิม</button></div>}
    {mode === "list" && <div className="space-y-3"><button type="button" className={secondaryButton} disabled={busy} onClick={() => setReload(n => n + 1)}>โหลดรายการโบนัสใหม่</button>
      {!loading && !page.rows.length && <p className="text-pretty rounded-lg bg-sand p-4">ยังไม่มีผลโบนัส กดสร้างโบนัสเพื่อเริ่มประเมินพนักงาน</p>}
      {page.rows.map(row => <article key={row.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-black/10 bg-white p-4"><button type="button" className="focus-ring min-w-0 flex-1 rounded text-left font-semibold" disabled={working} onClick={() => void run(async () => { setResult(await readIndividualBonus<IndividualBonusPreview>({ view: "detail", id: row.id })); setMode("detail"); })}>{row.profileName} · {row.days.length} วัน</button><strong className="tabular-nums">{bonusNumber(row.amount)} บาท</strong><button type="button" className={secondaryButton} disabled={working || !!pending} onClick={() => setDeletion(row)}>ลบผลโบนัส</button></article>)}
      {page.hasMore && <button type="button" className={secondaryButton} disabled={working} onClick={() => void loadMore()}>โหลดโบนัสเพิ่ม</button>}
    </div>}
    {mode === "create" && context && <div className="space-y-4">
      <ol aria-label="ขั้นตอนประเมินโบนัส" className="grid grid-cols-3 gap-2">{steps.map((s, i) => <li key={s} aria-current={step === i + 1 ? "step" : undefined} className={cn("rounded-lg border p-3 text-sm font-semibold", step === i + 1 ? "border-leaf bg-mint/40 text-leaf" : "border-black/10 text-ink/60")}>{i + 1}. {s}</li>)}</ol>
      <fieldset disabled={busy || !!pending} className="space-y-4">
        {step === 1 && <><label className="block text-sm font-semibold">พนักงานผู้รับโบนัส<select value={input.profileId} onChange={e => edit({ ...empty, profileId: e.target.value })} className="focus-ring mt-1 h-11 w-full rounded-md border border-black/15 bg-white px-3"><option value="">เลือกพนักงาน</option>{context.employees.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {input.profileId && <IndividualBonusCalendar context={context} input={input} month={month} location={location} setMonth={setMonth} setLocation={setLocation} change={selectDays} />}</>}
        {step === 2 && <IndividualBonusSettings input={input} context={context} change={(id, field, value, product) => edit({ ...input, branches: input.branches.map(b => b.locationId === id ? product && product !== "rubber" ? { ...b, [product]: { ...(b[product] ?? individualBranch(id)[product]!), [field]: value } } : { ...b, [field]: value } : b) })} />}
        {step === 3 && result && <IndividualBonusReview result={result} openSource={(id, loc, product) => {
          if (!saveIndividualDraft(profile.id, input)) { setError("ไม่สามารถเก็บแบบประเมินชั่วคราวได้ กรุณาลองใหม่ก่อนเปิดข้อมูลต้นทาง"); return; }
          setError(null); onOpenSource?.(id, loc, product);
        }} />}
        <div className="flex flex-col-reverse gap-3 border-t border-black/10 pt-4 sm:flex-row sm:items-center sm:justify-between"><button type="button" className={cn(secondaryButton, "inline-flex items-center justify-center gap-2 sm:min-w-32")} disabled={step === 1} onClick={() => { setStep(n => n - 1); setError(null); }}><ArrowLeft aria-hidden="true" size={18} />ย้อนกลับ</button>
          {step === 1 ? <button type="button" className={cn(primaryButton, "inline-flex items-center justify-center gap-2 sm:min-w-52")} onClick={() => { if (!input.profileId || !input.days.length) setError("เลือกพนักงานและวันที่อย่างน้อยหนึ่งวัน"); else { setStep(2); setError(null); } }}>ถัดไป: ตั้งค่ารายสาขา<ArrowRight aria-hidden="true" size={18} /></button>
            : step === 2 ? <button type="button" className={cn(primaryButton, "inline-flex items-center justify-center gap-2 sm:min-w-52")} onClick={() => void preview()}>ถัดไป: คำนวณและตรวจยอด<ArrowRight aria-hidden="true" size={18} /></button>
              : <button type="button" className={cn(primaryButton, "inline-flex items-center justify-center gap-2 sm:min-w-52")} disabled={!result?.canConfirm || previewKey !== key} onClick={() => void confirm()}><Check aria-hidden="true" size={18} />ยืนยันโบนัสรายบุคคล</button>}
        </div>
      </fieldset>
    </div>}
    {mode === "detail" && result && <><IndividualBonusReview result={result} openSource={onOpenSource} /><button type="button" className={secondaryButton} disabled={working || !!pending} onClick={() => setDeletion(result)}>ลบผลโบนัสนี้</button></>}
    <AlertDialog open={deletion !== null} title="ลบผลโบนัสรายบุคคล" description="ลบผลทั้งรายการเพื่อคืนวันที่ของพนักงานคนนี้ แล้วคำนวณใหม่ ไม่เปลี่ยนบิลหรือผลของพนักงานคนอื่น" confirmLabel="ลบผลโบนัส" busy={working} onCancel={() => { if (!working) setDeletion(null); }} onConfirm={() => void run(async () => { await writeIndividualBonus({ action: "deleteIndividual", id: deletion?.id }); setDeletion(null); setResult(null); setMode("list"); setReload(n => n + 1); })} />
    <AlertDialog confirmClassName="bg-commit hover:bg-commit/90" open={leave !== null} title="ออกจากการประเมินโบนัส" description={pending ? "คำขอที่ยังไม่ทราบผลถูกเก็บไว้ กลับมาตรวจคำขอเดิมก่อนเริ่มใหม่" : "หากออกไปดูต้นทาง แบบประเมินที่คำนวณแล้วจะเก็บไว้ชั่วคราวในแท็บนี้"} confirmLabel="ออกจากหน้านี้" onCancel={() => setLeave(null)} onConfirm={() => { const proceed = leave; setLeave(null); proceed?.(); }} />
  </section>;
}
