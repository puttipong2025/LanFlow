import { useCallback, useEffect, useRef, useState } from "react";
import { createReceiptPdfFile, sharePreparedReceiptPdf } from "@/lib/rubber-bills/print-receipt";

type Document = { html: string; filename: string };
type Retry = { file: File; current: () => boolean };

/** Purchase-only delivery; other document owners keep their download policy. */
export function usePurchasePdfShare() {
  const controllerRef = useRef<AbortController | null>(null);
  const isBusy = useCallback(() => controllerRef.current !== null, []);
  const [busy, setBusy] = useState(false), [waiting, setWaiting] = useState(false);
  const [retryDocument, setRetryDocument] = useState<Retry | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const cancel = useCallback(() => {
    controllerRef.current?.abort();
    setWaiting(false); setRetryDocument(null); setRetryError(null);
  }, []);
  useEffect(() => () => controllerRef.current?.abort(), []);

  const run = useCallback(async (current: () => boolean, build?: (signal: AbortSignal) => Promise<Document>, prepared?: File) => {
    if (controllerRef.current || !current()) return "cancelled" as const;
    const controller = new AbortController(); controllerRef.current = controller;
    setBusy(true); setRetryDocument(null); setRetryError(null);
    let file = prepared;
    const valid = () => !controller.signal.aborted && current();
    try {
      if (build) {
        setWaiting(true);
        const document = await build(controller.signal);
        controller.signal.throwIfAborted();
        file = await createReceiptPdfFile(document.html, document.filename, controller.signal);
        controller.signal.throwIfAborted();
        setWaiting(false);
        // Close the waiting dialog before opening the native share sheet.
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      }
      if (!file || !valid()) return "cancelled" as const;
      // Prepared retries reach this call before the first await, preserving click activation.
      const result = await sharePreparedReceiptPdf(file);
      if (result === "cancelled" && valid()) setRetryDocument({ file, current });
      return result;
    } catch (cause) {
      if (!valid()) return "cancelled" as const;
      if (file) {
        setRetryDocument({ file, current });
        setRetryError(cause instanceof Error && cause.message.includes("ไม่รองรับ") ? cause.message
          : "เปิดหน้าต่างแชร์อัตโนมัติไม่ได้ กรุณากดแชร์ PDF อีกครั้ง");
        return "cancelled" as const;
      }
      if (typeof cause === "object" && cause !== null && "name" in cause && cause.name === "AbortError") return "cancelled" as const;
      throw cause;
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      setBusy(false); setWaiting(false);
    }
  }, []);
  return { busy, waiting, isBusy, cancel, retryError, canRetry: Boolean(retryDocument?.current()),
    sharePdfOnly: (build: (signal: AbortSignal) => Promise<Document>, current: () => boolean) => run(current, build),
    retryShare: () => retryDocument ? run(retryDocument.current, undefined, retryDocument.file) : Promise.resolve("cancelled" as const),
  };
}
