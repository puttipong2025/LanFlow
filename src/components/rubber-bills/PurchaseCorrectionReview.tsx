"use client";

import { useQuery } from "@tanstack/react-query";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { formatNumber } from "@/lib/format";
import { isJsonObject } from "@/lib/validation/primitives";

type Review = {
  before: { netTotal: number; netWeight: number };
  after: { netTotal: number; netWeight: number };
  reportNumber: string | null;
  inTransfer: boolean;
  exports: { number: string; locationId: string }[];
};

function isReview(value: unknown): value is Review {
  return isJsonObject(value) && isJsonObject(value.before) && isJsonObject(value.after)
    && [value.before.netTotal, value.before.netWeight, value.after.netTotal, value.after.netWeight]
      .every(amount => typeof amount === "number" && Number.isFinite(amount))
    && (value.reportNumber === null || typeof value.reportNumber === "string")
    && typeof value.inTransfer === "boolean" && Array.isArray(value.exports)
    && value.exports.every(item => isJsonObject(item)
      && typeof item.number === "string" && typeof item.locationId === "string");
}

export function PurchaseCorrectionReview({ requestId }: { requestId: string }) {
  const review = useQuery({
    queryKey: ["purchaseCorrectionReview", requestId],
    queryFn: async (): Promise<Review | null> => {
      const { data, error } = await createSupabaseBrowserClient().rpc("get_purchase_correction_review", { p_request_id: requestId });
      if (error) throw new Error(error.message);
      if (data === null) return null;
      if (!isReview(data)) throw new Error("รูปแบบผลกระทบต่อเอกสารไม่ถูกต้อง");
      return data;
    },
  });
  if (review.isPending) return <p role="status" className="text-pretty text-sm text-ink/60">กำลังอ่านผลกระทบต่อเอกสาร</p>;
  if (review.isError) return <p role="alert" className="text-pretty text-sm text-danger">โหลดผลกระทบไม่สำเร็จ <button type="button" onClick={() => void review.refetch()} className="focus-ring rounded border px-2 py-1">ลองใหม่</button></p>;
  if (!review.data) return null;
  const { before, after, reportNumber, inTransfer, exports } = review.data;
  return <div className="space-y-2 rounded-md border border-black/15 p-3 text-sm">
    <p className="text-pretty font-semibold">แก้บิลที่ผูกเอกสาร</p>
    <p className="text-pretty tabular-nums">น้ำหนัก {formatNumber(before.netWeight)} → {formatNumber(after.netWeight)} กก.</p>
    <p className="text-pretty tabular-nums">ยอดสุทธิ {formatNumber(before.netTotal)} → {formatNumber(after.netTotal)} บาท</p>
    {reportNumber && <p className="text-pretty">รายงาน {reportNumber}</p>}
    <p className="text-pretty">{inTransfer ? "ปรับยอดค้างจ่ายหรือชำระเกินในรายการโอนเดิม" : "ระบบลงเงินรับคืนหรือจ่ายเพิ่มตามส่วนต่างเมื่ออนุมัติ"}</p>
    {exports.length > 0 && <p className="text-pretty">ส่งออกที่ได้รับผล {exports.map(item => item.number).join(", ")}</p>}
  </div>;
}
