import type { CurrencyPayment } from "@/lib/currency/payment";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requireAuth } from "@/lib/server/auth";
import { rpcErrorMessage, rpcErrorStatus } from "@/lib/server/time-payroll-rpc-errors";
import { readTimePayrollAmounts } from "@/lib/server/time-payroll-readback";
import { paymentAllocationSourceLabel } from "@/lib/time-tracking/payment-label";
import {
  buildPayrollSlipDocument,
  buildWithdrawalSlipDocument,
  canCreateSlipDocument,
} from "@/lib/time-tracking/slip-document";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function sourceMetadata(
  supabase: SupabaseClient,
  source: {
    profile_id: string;
    approved_by: string | null;
    expense_location_id: string | null;
    expense_location_name?: string | null;
    payment_channel?: string | null;
    currency_payment?: CurrencyPayment | null;
    payment_transfer_amount?: number | null;
    amount?: number | null;
    net_pay?: number | null;
  },
) {
  const [profile, approver] = await Promise.all([
    supabase.from("profiles").select("name").eq("id", source.profile_id).maybeSingle(),
    source.approved_by
      ? supabase.from("profiles").select("name").eq("id", source.approved_by).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (profile.error) throw profile.error;
  if (approver.error) throw approver.error;
  if (!profile.data) return null;

  const branchName = source.expense_location_name?.trim()
    || (source.expense_location_id ? "(ไม่พบชื่อสาขาผู้จ่าย)" : null);

  return {
    employeeName: profile.data.name as string,
    approverName: approver.data?.name as string | undefined,
    paymentLabel: paymentAllocationSourceLabel({
      channel: source.payment_channel,
      currencyPayment: source.currency_payment,
      transferAmount: Number(source.payment_transfer_amount || 0),
      sourceAmount: Number(source.amount ?? source.net_pay ?? 0),
      locationName: source.expense_location_name,
    }) ?? (branchName ? `จ่ายโดยสาขา ${branchName}` : "จ่ายนอกระบบ"),
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ sourceType: string; id: string }> },
) {
  const result = await requireAuth(request, { allowUserLanflow: true });
  if (!result.ok) return result.response;

  const { sourceType, id } = await params;
  if (!UUID_PATTERN.test(id) || (sourceType !== "withdrawal" && sourceType !== "payroll")) {
    return NextResponse.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
  }

  try {
    if (sourceType === "payroll") {
      const sourceResponse = await result.supabase
        .from("payroll_slips")
        .select("id, profile_id, month, gross_pay, total_deductions, net_pay, total_days, daily_wage, slip_data, status, approved_by, admin_comment, created_at, history_creator_name, expense_location_id, expense_location_name, payment_channel, payment_transfer_amount, currency_payment, approved_at, cancelled_at")
        .eq("id", id)
        .maybeSingle();
      if (sourceResponse.error) throw sourceResponse.error;
      const source = sourceResponse.data;
      if (!source || !canCreateSlipDocument(source.status, source.cancelled_at)) {
        return NextResponse.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
      }

      const metadata = await sourceMetadata(result.supabase, source);
      if (!metadata) return NextResponse.json({ error: "ไม่พบเอกสาร" }, { status: 404 });

      return NextResponse.json(buildPayrollSlipDocument({
        source: {
          ...source,
          status: source.status as "PENDING" | "APPROVED",
          approver_name: metadata.approverName,
          payment_label: source.status === "APPROVED"
            ? Number(source.net_pay) > 0
              ? metadata.paymentLabel
              : "ไม่มีการจ่าย (ยอดสุทธิ 0.00 บาท)"
            : null,
        },
        employeeName: metadata.employeeName,
        generatedAt: new Date().toISOString(),
      }));
    }

    const sourceResponse = await result.supabase
      .from("financial_transactions")
      .select("id, profile_id, amount, status, admin_comment, created_at, history_creator_name, remaining_amount, approved_by, expense_location_id, expense_location_name, payment_channel, payment_transfer_amount, currency_payment, approved_at, cancelled_at, effective_date, description")
      .eq("id", id)
      .eq("type", "WITHDRAWAL")
      .maybeSingle();
    if (sourceResponse.error) throw sourceResponse.error;
    const source = sourceResponse.data;
    if (!source || !canCreateSlipDocument(source.status, source.cancelled_at)) {
      return NextResponse.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
    }

    const month = source.effective_date.slice(0, 7);
    const [metadata, totalsResponse, attendanceResponse] = await Promise.all([
      sourceMetadata(result.supabase, source),
      result.supabase.rpc("get_time_payroll_user_totals", {
        p_profile_id: source.profile_id,
        p_month: month,
      }),
      result.supabase.rpc("get_time_payroll_attendance_month", {
        p_profile_id: source.profile_id,
        p_month: month,
      }),
    ]);
    if (!metadata) return NextResponse.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
    if (totalsResponse.error) throw totalsResponse.error;
    if (attendanceResponse.error) throw attendanceResponse.error;
    const { usedThisMonth } = readTimePayrollAmounts(attendanceResponse.data, totalsResponse.data, month);
    return NextResponse.json(buildWithdrawalSlipDocument({
      source: {
        ...source,
        status: source.status as "PENDING" | "APPROVED",
        approver_name: metadata.approverName,
        payment_label: source.status === "APPROVED" ? metadata.paymentLabel : null,
      },
      employeeName: metadata.employeeName,
      existingDeductions: usedThisMonth,
      attendance: attendanceResponse.data,
      generatedAt: new Date().toISOString(),
    }));
  } catch (error) {
    if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
      const status = rpcErrorStatus(error.message);
      if (status === 401 || status === 403) {
        return NextResponse.json({ error: rpcErrorMessage(error.message) }, { status });
      }
    }
    console.error("Failed to build time/payroll document:", error);
    return NextResponse.json({ error: "สร้างข้อมูลเอกสารไม่สำเร็จ" }, { status: 500 });
  }
}
