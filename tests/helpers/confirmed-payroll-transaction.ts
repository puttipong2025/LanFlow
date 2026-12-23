import type { SupabaseClient } from "@supabase/supabase-js";

export async function confirmedTransaction(service: SupabaseClient, id: string) {
  const { data, error } = await service.from("financial_transactions")
    .select("type,status,amount,payment_revision,expense_location_id")
    .eq("id", id).single();
  if (error) throw error;
  if (data.type === "WITHDRAWAL" && data.status === "APPROVED") {
    const children = await service.from("financial_transactions").select("id,amount,status")
      .eq("parent_debt_id", id).eq("type", "ADJUSTMENT").is("cancelled_at", null)
      .in("status", ["APPROVED", "PENDING"])
      .order("approved_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false }).order("id", { ascending: false });
    if (children.error) throw children.error;
    const latest = children.data.find(item => item.status === "APPROVED");
    const pending = children.data.find(item => item.status === "PENDING");
    return { transaction_id: id, expected: { ...data, latestTarget: latest?.amount ?? data.amount,
      latestApprovedAdjustmentId: latest?.id ?? null, pendingAdjustmentId: pending?.id ?? null } };
  }
  return { transaction_id: id, expected: data };
}

export async function deleteConfirmedTransaction(service: SupabaseClient, actor: SupabaseClient, id: string) {
  const { expected } = await confirmedTransaction(service, id);
  return actor.rpc("delete_time_tracking_transaction_checked", { p_transaction_id: id, p_expected: expected });
}
