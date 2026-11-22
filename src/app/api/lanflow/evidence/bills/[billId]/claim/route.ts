import { requireAuth } from "@/lib/server/auth";
import { canAccessEvidenceLocation, completionRpcError, evidenceError, noStoreJson, parseCompletionClaimPayload, parseCompletionResult, UUID_PATTERN, withEvidenceErrors } from "@/lib/server/weight-evidence";

export const dynamic = "force-dynamic";
type RouteContext = { params: Promise<{ billId: string }> };

export async function POST(request: Request, context: RouteContext) {
  return withEvidenceErrors(() => claimCompletion(request, context));
}

async function claimCompletion(request: Request, context: RouteContext) {
  const result = await requireAuth(request);
  if (!result.ok) return result.response;
  const { billId } = await context.params;
  const payload = parseCompletionClaimPayload(await request.json().catch(() => null));
  if (!UUID_PATTERN.test(billId) || !payload) return evidenceError(400, "INVALID_REQUEST", "ข้อมูล completion ไม่ถูกต้อง");
  if (!canAccessEvidenceLocation(result.auth, payload.locationId)) return evidenceError(403, "LOCATION_ACCESS_DENIED", "ไม่มีสิทธิ์เข้าถึงสาขานี้");

  const rpcArgs: Record<string, string | number> = {
    p_bill_id: billId,
    p_location_id: payload.locationId,
    p_revision_no: payload.revisionNo,
    p_completion_id: payload.completionId,
  };
  if ("manualCorrectionCount" in payload) {
    rpcArgs.p_manual_correction_count = payload.manualCorrectionCount;
  }
  const { data, error } = await result.supabase.rpc("claim_weight_evidence_completion", rpcArgs);
  if (error) return completionRpcError(error, "claim");
  const completion = parseCompletionResult(data, "claim");
  if (!completion) return evidenceError(503, "COMPLETION_CLAIM_INVALID", "ระบบไม่ตอบกลับสถานะ completion ที่ถูกต้อง", true);
  return noStoreJson(completion);
}
