"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatNumber } from "@/lib/format";
import { isJsonObject } from "@/lib/validation/primitives";
import { approvalReadSignal } from "@/lib/rubber-bills/approval";

type Review = {
  before: { netTotal: number; netWeight: number };
  after: { netTotal: number; netWeight: number };
  reportNumber: string | null;
  inTransfer: boolean;
  exports: { number: string; locationId: string }[];
  cancellationReview?: { cashBaht: number; cashKip: number; bankPaid: number; blockReason: string | null } | null;
  cancellationReason?: string | null;
};

function isReview(value: unknown): value is Review {
  return isJsonObject(value) && isJsonObject(value.before) && isJsonObject(value.after)
    && [value.before.netTotal, value.before.netWeight, value.after.netTotal, value.after.netWeight]
      .every(amount => typeof amount === "number" && Number.isFinite(amount))
    && (value.reportNumber === null || typeof value.reportNumber === "string")
    && typeof value.inTransfer === "boolean" && Array.isArray(value.exports)
    && (value.cancellationReview == null || (isJsonObject(value.cancellationReview)
      && [value.cancellationReview.cashBaht, value.cancellationReview.cashKip, value.cancellationReview.bankPaid]
        .every(amount => typeof amount === "number" && Number.isFinite(amount) && amount >= 0)
      && (value.cancellationReview.blockReason === null || typeof value.cancellationReview.blockReason === "string")))
    && (value.cancellationReason == null || typeof value.cancellationReason === "string")
    && value.exports.every(item => isJsonObject(item)
      && typeof item.number === "string" && typeof item.locationId === "string");
}

export function PurchaseCorrectionReview({ requestId, onReady }: { requestId: string; onReady?: (ready: boolean) => void }) {
  const review = useQuery({
    queryKey: ["purchaseCorrectionReview", requestId],
    refetchOnMount: "always",
    gcTime: 0,
    queryFn: async ({ signal }): Promise<Review | null> => {
      const { data, error } = await createSupabaseBrowserClient().rpc("get_purchase_correction_review", { p_request_id: requestId })
        .abortSignal(approvalReadSignal(signal));
      if (error) throw new Error(error.message);
      if (data === null) return null;
      if (!isReview(data)) throw new Error("รูปแบบผลกระทบต่อเอกสารไม่ถูกต้อง");
      return data;
    },
  });
  const ready = review.isSuccess && !review.isFetching && review.data?.cancellationReview?.blockReason === null;
  useEffect(() => {
    onReady?.(ready);
    return () => onReady?.(false);
  }, [onReady, ready]);
  if (review.isPending || review.isFetching) return <p role="status" className="text-pretty text-sm text-ink/60">กำลังอ่านผลกระทบต่อเอกสาร</p>;
  if (review.isError || (onReady && !review.data?.cancellationReview)) return <p role="alert" className="text-pretty text-sm text-danger">โหลดผลกระทบไม่สำเร็จ <button type="button" onClick={() => void review.refetch()} className="focus-ring rounded border px-2 py-1">ลองใหม่</button></p>;
  if (!review.data) return null;
  const { before, after, reportNumber, inTransfer, exports } = review.data;
  return <div className="space-y-2 rounded-md border border-black/15 p-3 text-sm">
    <p className="text-pretty font-semibold">{review.data.cancellationReview ? "ขอยกเลิกบิล" : "แก้บิลที่ผูกเอกสาร"}</p>
    {review.data.cancellationReview && <div className="space-y-1 text-pretty tabular-nums">
      <p>เหตุผล {review.data.cancellationReason}</p>
      <p>เงินสดที่ต้องได้รับคืนครบก่อนอนุมัติ {formatNumber(review.data.cancellationReview.cashBaht)} บาท และ {formatNumber(review.data.cancellationReview.cashKip)} กีบ</p>
      <p>ยอดโอนที่เก็บหลักฐานไว้ {formatNumber(review.data.cancellationReview.bankPaid)} บาท</p>
      {review.data.cancellationReview.blockReason && <p role="alert" className="text-danger">{review.data.cancellationReview.blockReason}</p>}
    </div>}
    <p className="text-pretty tabular-nums">น้ำหนัก {formatNumber(before.netWeight)} → {formatNumber(after.netWeight)} กก.</p>
    <p className="text-pretty tabular-nums">ยอดสุทธิ {formatNumber(before.netTotal)} → {formatNumber(after.netTotal)} บาท</p>
    {reportNumber && <p className="text-pretty">รายงาน {reportNumber}</p>}
    <p className="text-pretty">{inTransfer ? "ปรับยอดค้างจ่ายหรือชำระเกินในรายการโอนเดิม" : "ระบบลงเงินรับคืนหรือจ่ายเพิ่มตามส่วนต่างเมื่ออนุมัติ"}</p>
    {exports.length > 0 && <p className="text-pretty">ส่งออกที่ได้รับผล {exports.map(item => item.number).join(", ")}</p>}
  </div>;
}
