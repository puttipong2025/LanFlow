import { requestPurchaseProduct } from "@/lib/purchase-product";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";
import {
  isUuid,
  mapRubberExportRow,
  rubberExportErrorResponse,
} from "@/lib/server/rubber-export-response";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ exportId: string }> };

const detailColumns = `
  rubber_export_payments(contract_version,payment_status,revision,paid_at,paid_by_name),
  id, product_type, export_no, location_id, status, previous_status,
  original_weight_total, paid_total, rubber_value_total, average_price, current_weight,
  weight_loss_percent, work_rate, other_operating_cost, work_total,
  expense_destination, created_by_name, created_at,
  verified_by_name, verified_at, sold_out_at, sold_out_by_name, deleted_by_name,
  deleted_at, report_lock_no, age_cutoff_at, average_age_hours,
  oldest_age_hours, estimated_age_item_count, locations(name),
  export_vehicle_weigh_bill_reservations(count),
  rubber_export_items(
    id, source_report_item_id, source_bill_id, bill_date, bill_no,
    customer_name, eligibility_at, net_weight, paid_amount, rubber_value_amount
  )
`;

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const { exportId } = await context.params;
    if (!isUuid(exportId)) {
      return NextResponse.json({ error: "รหัสรายการส่งออกไม่ถูกต้อง" }, { status: 400 });
    }
    const [
      { data: row, error },
      { data: ageDetail, error: ageError },
      { data: workTransferIds, error: workTransferError },
      { data: weightAdjustments, error: adjustmentsError },
    ] = await Promise.all([
      result.supabase
        .from("rubber_exports")
        .select(detailColumns)
        .eq("id", exportId)
        .eq("product_type", requestPurchaseProduct(request))
        .in("status", ["draft", "verified"])
        .maybeSingle(),
      result.supabase.rpc("get_rubber_export_age_detail", { p_export_id: exportId }),
      result.supabase.rpc("get_rubber_export_work_transfer_ids", { p_export_ids: [exportId] }),
      result.supabase.from("rubber_export_weight_adjustments")
        .select("id, previous_weight, current_weight, previous_loss_percent, loss_percent, actor_name, adjusted_at, note")
        .eq("export_id", exportId).order("adjusted_at", { ascending: false }).order("id", { ascending: false }).limit(20),
    ]);
    if (error) return rubberExportErrorResponse(error.message);
    if (!row) return NextResponse.json({ error: "ไม่พบรายการส่งออก" }, { status: 404 });
    if (ageError) return rubberExportErrorResponse(ageError.message);
    if (workTransferError) return rubberExportErrorResponse(workTransferError.message);
    if (adjustmentsError) return rubberExportErrorResponse(adjustmentsError.message);

    const age = (ageDetail ?? {}) as Record<string, any>;
    const itemAges = new Map(
      ((age.items ?? []) as Record<string, any>[]).map((item) => [item.itemId, item]),
    );
    const officialItemAges = new Map(
      ((age.officialItems ?? []) as Record<string, any>[]).map((item) => [item.itemId, item]),
    );

    const summary = mapRubberExportRow({
      ...row,
      official_age_cutoff_at: row.age_cutoff_at,
      official_average_age_hours: row.average_age_hours,
      official_oldest_age_hours: row.oldest_age_hours,
      official_estimated_age_item_count: row.estimated_age_item_count,
      age_calculated_at: age.calculatedAt ?? null,
      average_age_hours: age.averageAgeHours ?? null,
      oldest_age_hours: age.oldestAgeHours ?? null,
      estimated_age_item_count: age.estimatedAgeItemCount ?? null,
      receipt_bill_id: age.receivedBy?.billId ?? null,
      receipt_bill_no: age.receivedBy?.billNo ?? null,
      receipt_location_name: age.receivedBy?.locationName ?? null,
      has_work_transfer: (workTransferIds ?? []).includes(row.id),
      rubber_export_items: [{ count: row.rubber_export_items.length }],
    } as Record<string, any>);
    return NextResponse.json({
      ...summary,
      weightAdjustments: (weightAdjustments ?? []).map((entry) => ({
        id: entry.id, previousWeight: Number(entry.previous_weight), currentWeight: Number(entry.current_weight),
        previousLossPercent: Number(entry.previous_loss_percent), lossPercent: Number(entry.loss_percent),
        actorName: entry.actor_name, adjustedAt: entry.adjusted_at, note: entry.note,
      })),
      items: row.rubber_export_items
        .map((item) => ({
          id: item.id,
          sourceReportItemId: item.source_report_item_id,
          sourceBillId: item.source_bill_id,
          billDate: item.bill_date,
          billNo: item.bill_no,
          customerName: item.customer_name,
          eligibilityAt: item.eligibility_at,
          netWeight: Number(item.net_weight),
          paidAmount: Number(item.paid_amount),
          rubberValueAmount: Number(item.rubber_value_amount),
          ageHours: itemAges.get(item.id)?.ageHours ?? null,
          officialAgeHours: officialItemAges.get(item.id)?.ageHours ?? null,
          ageIsEstimated: Boolean(itemAges.get(item.id)?.ageIsEstimated),
        }))
        .sort((left, right) =>
          left.eligibilityAt.localeCompare(right.eligibilityAt)
          || left.sourceBillId.localeCompare(right.sourceBillId)
        ),
    }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return rubberExportErrorResponse("INTERNAL_ERROR");
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const { exportId } = await context.params;
    if (!isUuid(exportId)) {
      return NextResponse.json({ error: "รหัสรายการส่งออกไม่ถูกต้อง" }, { status: 400 });
    }
    const payload: unknown = await request.json().catch(() => null);
    if (
      payload === null
      || typeof payload !== "object"
      || Array.isArray(payload)
      || !Object.prototype.hasOwnProperty.call(payload, "currentWeight")
      || !Object.prototype.hasOwnProperty.call(payload, "workRate")
      || !Object.prototype.hasOwnProperty.call(payload, "otherOperatingCost")
    ) {
      return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }
    const values = payload as {
      currentWeight: unknown;
      workRate: unknown;
      otherOperatingCost: unknown;
    };
    if (
      (values.currentWeight != null && (
        typeof values.currentWeight !== "number"
        || !Number.isFinite(values.currentWeight)
        || values.currentWeight <= 0
      ))
      || (values.workRate != null && (
        typeof values.workRate !== "number"
        || !Number.isFinite(values.workRate)
        || values.workRate < 0
      ))
      || (values.otherOperatingCost != null && (
        typeof values.otherOperatingCost !== "number"
        || !Number.isFinite(values.otherOperatingCost)
        || values.otherOperatingCost < 0
      ))
    ) {
      return NextResponse.json({ error: "กรุณากรอกน้ำหนักและค่าใช้จ่ายให้ถูกต้อง" }, { status: 400 });
    }

    const { data, error } = await result.supabase.rpc("update_rubber_export", {
      p_export_id: exportId,
      p_current_weight: values.currentWeight ?? null,
      p_work_rate: values.workRate ?? null,
      p_other_operating_cost: values.otherOperatingCost ?? 0,
    });
    if (error) return rubberExportErrorResponse(error.message);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return rubberExportErrorResponse("INTERNAL_ERROR");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const { exportId } = await context.params;
    if (!isUuid(exportId)) {
      return NextResponse.json({ error: "รหัสรายการส่งออกไม่ถูกต้อง" }, { status: 400 });
    }
    const { data, error } = await result.supabase.rpc("delete_rubber_export", {
      p_export_id: exportId,
    });
    if (error) return rubberExportErrorResponse(error.message);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return rubberExportErrorResponse("INTERNAL_ERROR");
  }
}
