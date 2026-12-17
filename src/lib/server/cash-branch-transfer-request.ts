import { NextResponse } from "next/server";
import { readBoundedUtf8Body } from "@/lib/server/bounded-utf8-body";
import { isJsonObject } from "@/lib/validation/primitives";

const MAX_CASH_TRANSFER_BODY_BYTES = 16 * 1024;

export async function readCashTransferBody(request: Request, invalidMessage: string) {
  const input = await readBoundedUtf8Body(request, MAX_CASH_TRANSFER_BODY_BYTES).catch(() => null);
  if (input?.status === "too_large") {
    return { ok: false as const, response: NextResponse.json({ error: "ข้อมูลรายการเงินสดใหญ่เกินไป" }, { status: 413 }) };
  }
  if (input?.status === "ok") {
    try {
      const payload: unknown = JSON.parse(input.text);
      if (isJsonObject(payload)) return { ok: true as const, payload };
    } catch { /* Malformed JSON is a request error. */ }
  }
  return { ok: false as const, response: NextResponse.json({ error: invalidMessage }, { status: 400 }) };
}
