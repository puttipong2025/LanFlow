import { cashCountLockResponse } from "@/lib/server/cash-count-lock-response";
import { NextResponse } from "next/server";

import { hasSystemManagerAccess, type AuthTokenPayload } from "@/lib/server/auth";
import { summarizeUpstreamError } from "@/lib/server/auth-access-failure";
import { isIsoTimestamp, isPostgresInteger, isoTimestampMicros, isUuidV1ToV8 as isWexUuid } from "@/lib/validation/primitives";
import type {
  WexDetails,
  WexLine,
  WexLineInput,
  WexReservedRubberExport,
  WexSummary,
} from "@/types/export-vehicle-weigh-bills";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };
const UNCONFIRMED_MESSAGE = "ยังยืนยันผลรายการบิลรถส่งออกไม่ได้ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ";

type JsonRecord = Record<string, unknown>;

export type CreateExportVehicleWeighBillPayload = {
  locationId: string;
  lines: WexLineInput[];
  rubberExportIds: string[];
};

export type UpdateExportVehicleWeighBillPayload = Omit<CreateExportVehicleWeighBillPayload, "locationId"> & {
  expectedRevision: number;
};

export { isWexUuid };

export function canManageExportVehicleWeighBills(auth: AuthTokenPayload, locationId: string) {
  return hasSystemManagerAccess(auth)
    || (auth.role === "admin"
      && auth.locationIds.some((id) => id.toLowerCase() === locationId.toLowerCase()));
}

export function withExportVehicleWeighBillNoStore(response: NextResponse) {
  response.headers.set("Cache-Control", NO_STORE_HEADERS["Cache-Control"]);
  return response;
}

export function exportVehicleWeighBillJson(
  body: unknown,
  init: { status?: number } = {},
) {
  return NextResponse.json(body, { ...init, headers: NO_STORE_HEADERS });
}

export function exportVehicleWeighBillErrorResponse(message: string) {
  const locked = cashCountLockResponse(message);
  if (locked) return locked;
  const status = message.includes("WEX_INVALID")
    ? 400
    : message.includes("WEX_FORBIDDEN") || message.includes("ไม่มีสิทธิ์")
      ? 403
      : message.includes("WEX_NOT_FOUND") || message.includes("ไม่พบ")
        ? 404
        : message.includes("WEX_STALE")
          || message.includes("WEX_PRODUCT_MISMATCH")
          || message.includes("WEX_REX_")
          || message.includes("WEX_CARRIER_")
          || message.includes("WEX_OVERWEIGHT")
          || message.includes("WEX_INCOMPLETE_WEIGHING")
          || message.includes("WEX_RESERVATION_LOCKED")
          || message.includes("ถูกจอง")
          ? 409
          : 500;
  return status === 500
    ? unexpectedExportVehicleWeighBillResponse({ message })
    : exportVehicleWeighBillJson({ error: message }, { status });
}

export function unexpectedExportVehicleWeighBillResponse(error: unknown) {
  console.error("Export vehicle weigh bill request failed", summarizeUpstreamError(error));
  return exportVehicleWeighBillJson({ error: UNCONFIRMED_MESSAGE }, { status: 500 });
}

export function unconfirmedExportVehicleWeighBillResponse() {
  return exportVehicleWeighBillJson({ error: UNCONFIRMED_MESSAGE }, { status: 503 });
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWeighBillIdentity(value: unknown, wexId?: string): value is JsonRecord {
  return isRecord(value)
    && isWexUuid(value.id)
    && (wexId === undefined || value.id.toLowerCase() === wexId.toLowerCase())
    && typeof value.wexNo === "string"
    && value.wexNo.trim().length > 0;
}

export function isWexSaveReceipt(value: unknown, revision: number, wexId?: string) {
  return isWeighBillIdentity(value, wexId) && value.revision === revision;
}

export function isWexDeleteReceipt(value: unknown, wexId: string) {
  return isWeighBillIdentity(value, wexId) && value.status === "deleted";
}

function isWeighWeight(value: unknown): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= 0
    && value <= 999_999_999_999.99
    && Number(value.toFixed(2)) === value;
}

function normalizeLines(value: unknown): WexLineInput[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) return null;

  const lines: WexLineInput[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) return null;
    const vehicleRegistration = typeof raw.vehicleRegistration === "string"
      ? raw.vehicleRegistration.trim().replace(/\s+/gu, " ")
      : "";
    if (
      raw.carrierId !== undefined
      && raw.carrierId !== null
      && typeof raw.carrierId !== "string"
    ) return null;
    if (
      raw.carrierName !== undefined
      && raw.carrierName !== null
      && typeof raw.carrierName !== "string"
    ) return null;
    const carrierId = typeof raw.carrierId === "string" && raw.carrierId.trim()
      ? raw.carrierId.trim()
      : null;
    const carrierName = typeof raw.carrierName === "string"
      ? raw.carrierName.trim().replace(/\s+/gu, " ") || null
      : null;
    const inboundAt = raw.inboundAt;
    const outboundAt = raw.outboundAt ?? null;
    const { inboundWeight, outboundWeight } = raw;
    if (
      !vehicleRegistration
      || vehicleRegistration.length > 64
      || (carrierId !== null && !isWexUuid(carrierId))
      || !isIsoTimestamp(inboundAt)
      || !isWeighWeight(inboundWeight) || inboundWeight === 0
      || !isWeighWeight(outboundWeight)
    ) return null;

    if (outboundAt === null) {
      if (outboundWeight !== 0) return null;
    } else if (
      !isIsoTimestamp(outboundAt)
      || isoTimestampMicros(outboundAt) <= isoTimestampMicros(inboundAt)
      || outboundWeight <= inboundWeight
    ) return null;

    lines.push({
      vehicleRegistration,
      carrierId,
      carrierName,
      inboundAt,
      inboundWeight,
      outboundAt,
      outboundWeight,
    });
  }

  if (new Set(lines.map((item) => item.vehicleRegistration.toLocaleLowerCase("th-TH"))).size !== lines.length) {
    return null;
  }
  return lines;
}

function normalizeRubberExportIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every(isWexUuid)) return null;
  const ids = value.map((id) => id.toLowerCase());
  return new Set(ids).size === ids.length ? ids : null;
}

export function parseCreateExportVehicleWeighBillPayload(
  value: unknown,
): CreateExportVehicleWeighBillPayload | null {
  if (!isRecord(value) || !isWexUuid(value.locationId)) return null;
  const lines = normalizeLines(value.lines);
  const rubberExportIds = normalizeRubberExportIds(value.rubberExportIds);
  return lines && rubberExportIds
    ? { locationId: value.locationId, lines, rubberExportIds }
    : null;
}

export function parseUpdateExportVehicleWeighBillPayload(
  value: unknown,
): UpdateExportVehicleWeighBillPayload | null {
  if (!isRecord(value) || !isPostgresInteger(value.expectedRevision) || value.expectedRevision < 1) {
    return null;
  }
  const lines = normalizeLines(value.lines);
  const rubberExportIds = normalizeRubberExportIds(value.rubberExportIds);
  return lines && rubberExportIds
    ? { expectedRevision: value.expectedRevision, lines, rubberExportIds }
    : null;
}

export function parseDeleteExportVehicleWeighBillPayload(value: unknown) {
  if (!isRecord(value) || !isPostgresInteger(value.expectedRevision) || value.expectedRevision < 1) {
    return null;
  }
  return { expectedRevision: value.expectedRevision };
}

function storedNumber(value: unknown): number | null {
  const parsed = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

function relation(value: unknown): JsonRecord | undefined {
  if (Array.isArray(value)) return isRecord(value[0]) ? value[0] : undefined;
  return isRecord(value) ? value : undefined;
}

function sumWeightHundredths(rows: unknown[], column: "net_weight" | "current_weight"): number | null {
  let total = 0;
  for (const row of rows) {
    if (!isRecord(row)) return null;
    const raw = row[column];
    const weight = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
    if (!isWeighWeight(weight)) return null;
    total += Math.round(weight * 100);
  }
  return Number.isSafeInteger(total) ? total : null;
}

export function mapExportVehicleWeighBillSummary(row: unknown, locationId: string): WexSummary | null {
  if (!isRecord(row)
    || !isWexUuid(row.id)
    || !isWexUuid(row.location_id) || row.location_id.toLowerCase() !== locationId.toLowerCase()
    || typeof row.wex_no !== "string" || !row.wex_no.trim()
    || typeof row.created_by_name !== "string"
    || !isPostgresInteger(row.revision) || row.revision < 1
    || !isIsoTimestamp(row.created_at) || !isIsoTimestamp(row.updated_at)
    || !Array.isArray(row.export_vehicle_weigh_lines)
    || !Array.isArray(row.export_vehicle_weigh_bill_reservations)) {
    return null;
  }

  const lines = row.export_vehicle_weigh_lines;
  const reservations = row.export_vehicle_weigh_bill_reservations;
  const vehicleHundredths = sumWeightHundredths(lines, "net_weight");
  const reservedHundredths = sumWeightHundredths(reservations, "current_weight");
  if (vehicleHundredths === null || reservedHundredths === null) return null;

  const location = relation(row.locations);
  return {
    id: row.id,
    wexNo: row.wex_no,
    locationId: row.location_id,
    locationName: typeof location?.name === "string" ? location.name : "",
    revision: row.revision,
    vehicleCount: lines.length,
    rubberExportCount: reservations.length,
    vehicleNetWeight: vehicleHundredths / 100,
    reservedRubberWeight: reservedHundredths / 100,
    remainingWeight: (vehicleHundredths - reservedHundredths) / 100,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapExportVehicleWeighBillDetail(value: unknown, wexId?: string): WexDetails | null {
  if (!isWeighBillIdentity(value, wexId)
    || !isWexUuid(value.locationId)
    || !isPostgresInteger(value.revision) || value.revision < 1
    || !isIsoTimestamp(value.createdAt) || !isIsoTimestamp(value.updatedAt)
    || typeof value.locationName !== "string" || typeof value.createdByName !== "string"
    || !Array.isArray(value.lines) || !value.lines.every(isRecord)
    || !Array.isArray(value.rubberExports) || !value.rubberExports.every(isRecord)) {
    return null;
  }

  const lines: WexLine[] = [];
  for (const item of value.lines) {
    const normalized = normalizeLines([{
      ...item,
      inboundWeight: storedNumber(item.inboundWeight),
      outboundWeight: storedNumber(item.outboundWeight),
    }])?.[0];
    const netWeight = storedNumber(item.netWeight);
    if (!normalized || !isWexUuid(item.id)
      || !isPostgresInteger(item.sequenceNo) || item.sequenceNo < 1 || item.sequenceNo > 2
      || !isWeighWeight(netWeight)) return null;
    lines.push({ ...normalized, id: item.id, sequenceNo: item.sequenceNo, netWeight });
  }

  const rubberExports: WexReservedRubberExport[] = [];
  for (const item of value.rubberExports) {
    const currentWeight = storedNumber(item.currentWeight);
    if (!isWexUuid(item.rubberExportId) || typeof item.exportNo !== "string" || !item.exportNo.trim()
      || !isWeighWeight(currentWeight) || currentWeight === 0) return null;
    rubberExports.push({ rubberExportId: item.rubberExportId, exportNo: item.exportNo, currentWeight });
  }

  const vehicleNetWeight = storedNumber(value.vehicleNetWeight);
  const reservedRubberWeight = storedNumber(value.reservedRubberWeight);
  const remainingWeight = storedNumber(value.remainingWeight);
  if (!isWeighWeight(vehicleNetWeight) || !isWeighWeight(reservedRubberWeight)
    || remainingWeight === null || !isWeighWeight(Math.abs(remainingWeight))
    || value.vehicleCount !== lines.length || value.rubberExportCount !== rubberExports.length) return null;

  return {
    id: String(value.id),
    wexNo: String(value.wexNo),
    locationId: value.locationId,
    locationName: value.locationName,
    revision: value.revision,
    vehicleCount: lines.length,
    rubberExportCount: rubberExports.length,
    vehicleNetWeight,
    reservedRubberWeight,
    remainingWeight,
    createdByName: value.createdByName,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    lines,
    rubberExports,
  };
}
