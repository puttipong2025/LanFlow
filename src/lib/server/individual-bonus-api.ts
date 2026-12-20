import type { SupabaseClient } from "@supabase/supabase-js";
import { isIsoTimestamp, isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";
import { parseIndividualBonus } from "@/lib/branch-bonus/individual-input";
import { bonusError, bonusResponse } from "./branch-bonus-response";

export async function individualBonusGet(db: SupabaseClient, params: URLSearchParams) {
  const view = params.get("view") ?? "list", id = params.get("id"), profile = params.get("profileId"), month = params.get("month");
  const before = params.get("before"), beforeId = params.get("beforeId");
  if ((id !== null && !isUuid(id)) || (profile !== null && !isUuid(profile))
    || (month !== null && !isIsoTimestamp(`${month}-01T00:00:00Z`))
    || (before !== null && (!isIsoTimestamp(before) || !isUuid(beforeId))) || (beforeId !== null && before === null)
    || !["list", "context", "detail"].includes(view) || (view === "detail" && !id)) return bonusResponse({ error: "เงื่อนไขโบนัสไม่ถูกต้อง" }, 400);
  const result = view === "context" ? await db.rpc("get_individual_bonus_context", { p_profile: profile, p_month: month })
    : view === "detail" ? await db.rpc("get_individual_bonus", { p_id: id })
      : await db.rpc("list_individual_bonuses", { p_before: before, p_before_id: beforeId });
  if (result.error) return bonusError(result.error);
  if (result.data === null || (view === "detail"
    && (!isJsonObject(result.data) || !sameUuid(result.data.id, id)))) return bonusError(null);
  return bonusResponse(result.data);
}
export async function individualBonusPost(db: SupabaseClient, body: Record<string, unknown>) {
  if (Object.keys(body).some(k => !["model", "action", "input", "id", "expected"].includes(k))) return bonusResponse({ error: "ข้อมูลคำขอไม่ถูกต้อง" }, 400);
  const action = body.action;
  if (action === "deleteIndividual") {
    if (!isUuid(body.id)) return bonusResponse({ error: "ไม่พบรายการที่จะลบ" }, 400);
    const result = await db.rpc("delete_individual_bonus", { p_id: body.id });
    return result.error ? bonusError(result.error)
      : !isJsonObject(result.data) || result.data.deleted !== true ? bonusError(null) : bonusResponse(result.data);
  }
  if (action !== "previewIndividual" && action !== "confirmIndividual") return bonusResponse({ error: "คำสั่งไม่ถูกต้อง" }, 400);
  const input = isJsonObject(body.input) ? parseIndividualBonus(body.input) : null;
  if (!input || (action === "confirmIndividual" && (!isUuid(body.id) || typeof body.expected !== "string" || !/^[a-f0-9]{32}$/.test(body.expected)))) return bonusResponse({ error: "ตรวจวัน สาขา เป้า และสัดส่วนรวม 100%" }, 400);
  const result = action === "previewIndividual" ? await db.rpc("preview_individual_bonus", { p_input: input })
    : await db.rpc("confirm_individual_bonus", { p_id: body.id, p_input: input, p_expected: body.expected });
  if (result.error) return bonusError(result.error);
  if (result.data === null || (action === "confirmIndividual"
    && (!isJsonObject(result.data) || !sameUuid(result.data.id, body.id)))) return bonusError(null);
  return bonusResponse(result.data);
}
