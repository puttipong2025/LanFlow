import type { SupabaseClient } from "@supabase/supabase-js";

// Read the fixtures with the setup client but always delete as the tested actor.
export async function deleteConfirmedPayrollSlip(service: SupabaseClient, actor: SupabaseClient, id: string) {
  const { data, error } = await service.from("payroll_slips")
    .select("month, status, net_pay, payment_revision, expense_location_id")
    .eq("id", id).single();
  if (error) return { data: null, error };
  return actor.rpc("delete_time_tracking_payroll_slip_checked", { p_slip_id: id, p_expected: data });
}
