import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/server/auth";
import {
  canAccessRubberExports,
  isUuid,
  rubberExportErrorResponse,
} from "@/lib/server/rubber-export-response";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const result = await requireAuth(request);
    if (!result.ok) return result.response;
    const payload = await request.json().catch(() => null) as {
      locationId?: string;
      selectedReportItemIds?: string[];
      exportId?: string;
    } | null;
    const selectedIds = payload?.selectedReportItemIds;
    if (
      !isUuid(payload?.locationId)
      || !Array.isArray(selectedIds)
      || selectedIds.length === 0
      || selectedIds.some((id) => !isUuid(id))
      || new Set(selectedIds).size !== selectedIds.length
      || (payload?.exportId !== undefined && !isUuid(payload.exportId))
    ) {
      return NextResponse.json({ error: "กรุณาเลือกบิลอย่างน้อย 1 ใบและห้ามเลือกซ้ำ" }, { status: 400 });
    }
    if (!canAccessRubberExports(result.auth, payload.locationId)) {
      return NextResponse.json({ error: "ไม่มีสิทธิ์ดูตัวอย่างรายการของสาขานี้" }, { status: 403 });
    }

    const { data, error } = await result.supabase.rpc("preview_rubber_export", {
      p_location_id: payload.locationId,
      p_selected_report_item_ids: selectedIds,
      ...(payload.exportId ? { p_current_export_id: payload.exportId } : {}),
    });
    if (error) return rubberExportErrorResponse(error.message);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return rubberExportErrorResponse("INTERNAL_ERROR");
  }
}
