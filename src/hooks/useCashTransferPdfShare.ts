import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { createReceiptPdfFile, sharePreparedReceiptPdf } from "@/lib/rubber-bills/print-receipt";

type BuildDocument = (signal: AbortSignal) => Promise<{ html: string; filename: string }>;

export function useCashTransferPdfShare(ownerUserId: string, locationId: string) {
  const scope = useMemo(() => ({ ownerUserId, locationId }), [ownerUserId, locationId]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const mountedRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [retryFile, setRetryFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    setWaiting(false);
    setRetryFile(null);
    setError(null);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    setRetryFile(null);
    setError(null);
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, [ownerUserId, locationId]);

  const run = useCallback(async (buildDocument?: BuildDocument, preparedFile?: File) => {
    // An old save callback can return after scope cleanup has already run.
    if (!mountedRef.current || scopeRef.current !== scope || controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError(null);
    setRetryFile(null);
    let file = preparedFile;
    try {
      if (buildDocument) {
        setWaiting(true);
        const document = await buildDocument(controller.signal);
        controller.signal.throwIfAborted();
        file = await createReceiptPdfFile(document.html, document.filename, controller.signal);
        controller.signal.throwIfAborted();
        setWaiting(false);
      }
      if (!file) return;
      controller.signal.throwIfAborted();
      const delivery = await sharePreparedReceiptPdf(file);
      if (!controller.signal.aborted && delivery === "shared") toast.success("แชร์ PDF รายละเอียดเงินสดแล้ว");
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (file) {
        setRetryFile(file);
        setError(cause instanceof Error && cause.message.includes("ไม่รองรับ")
          ? cause.message : "เปิดหน้าต่างแชร์อัตโนมัติไม่ได้ กรุณากดแชร์ PDF อีกครั้ง");
      } else {
        toast.error(cause instanceof Error ? cause.message : "สร้าง PDF รายละเอียดเงินสดไม่สำเร็จ");
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      setBusy(false);
      setWaiting(false);
    }
  }, [scope]);

  return { busy, waiting, retryFile, error, cancel,
    share: (buildDocument: BuildDocument) => run(buildDocument),
    retry: () => retryFile ? run(undefined, retryFile) : Promise.resolve(),
  };
}
