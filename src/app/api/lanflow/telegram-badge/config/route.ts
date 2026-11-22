import { NextRequest, NextResponse } from "next/server";

import { requireSystemManager } from "@/lib/server/auth";
import { summarizeUpstreamError } from "@/lib/server/auth-access-failure";
import {
  isIsoTimestamp,
  isJsonObject,
  managementAuthFailure,
} from "@/lib/server/management-route-error";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
};
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const BADGE_KEY_PATTERN = /^[a-z0-9_]+$/;

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNullableIsoTimestamp(value: unknown): value is string | null {
  return value === null || isIsoTimestamp(value);
}

function isTelegramConfigPayload(value: unknown): value is Record<string, unknown> {
  if (!isJsonObject(value) || "botToken" in value) return false;
  return (
    typeof value.enabled === "boolean"
    && typeof value.chatId === "string"
    && typeof value.startTime === "string"
    && TIME_PATTERN.test(value.startTime)
    && typeof value.endTime === "string"
    && TIME_PATTERN.test(value.endTime)
    && value.startTime < value.endTime
    && Number.isInteger(value.intervalMinutes)
    && Number(value.intervalMinutes) >= 10
    && Number(value.intervalMinutes) <= 240
    && Array.isArray(value.enabledBadgeKeys)
    && value.enabledBadgeKeys.every(
      (key) => typeof key === "string" && BADGE_KEY_PATTERN.test(key),
    )
    && typeof value.tokenConfigured === "boolean"
    && Array.isArray(value.catalog)
    && value.catalog.every(
      (item) => isJsonObject(item)
        && typeof item.key === "string"
        && BADGE_KEY_PATTERN.test(item.key)
        && typeof item.moduleLabel === "string"
        && typeof item.statusLabel === "string"
        && Number.isInteger(item.sortOrder),
    )
    && isNullableIsoTimestamp(value.lastAttemptAt)
    && isNullableIsoTimestamp(value.lastSuccessAt)
    && isNullableString(value.lastError)
    && isIsoTimestamp(value.updatedAt)
    && isNullableString(value.updatedByName)
  );
}

function toPublicTelegramConfig(value: unknown) {
  if (!isTelegramConfigPayload(value)) return null;
  const catalog = value.catalog as Array<Record<string, unknown>>;
  const catalogKeys = new Set(catalog.map((item) => item.key as string));
  const enabledBadgeKeys = [...new Set(value.enabledBadgeKeys as string[])]
    .filter((key) => catalogKeys.has(key));
  return {
    enabled: value.enabled,
    chatId: value.chatId,
    startTime: value.startTime,
    endTime: value.endTime,
    intervalMinutes: value.intervalMinutes,
    enabledBadgeKeys,
    tokenConfigured: value.tokenConfigured,
    catalog: catalog.map((item) => ({
      key: item.key,
      moduleLabel: item.moduleLabel,
      statusLabel: item.statusLabel,
      sortOrder: item.sortOrder,
    })),
    lastAttemptAt: value.lastAttemptAt,
    lastSuccessAt: value.lastSuccessAt,
    lastError: value.lastError,
    updatedAt: value.updatedAt,
    updatedByName: value.updatedByName,
  };
}

function errorResponse(message: string, status: number) {
  return NextResponse.json(
    { errorMessage: message },
    { status, headers: NO_STORE_HEADERS },
  );
}

function rpcErrorResponse(
  error: { code?: string; message?: string } | null | undefined,
  message: string,
) {
  console.error("Telegram badge config unavailable", summarizeUpstreamError(error));
  return errorResponse(message, error?.code === "P0001" ? 400 : 500);
}

export async function GET(request: NextRequest) {
  const authCheck = await requireSystemManager(request);
  if (!authCheck.ok) return managementAuthFailure(authCheck.response);

  let configResult;
  try {
    configResult = await authCheck.supabase.rpc("get_telegram_badge_config");
  } catch (error) {
    console.error("Telegram badge config read failed", summarizeUpstreamError(error));
    return errorResponse("โหลดการตั้งค่า Telegram ไม่สำเร็จ", 500);
  }
  if (configResult.error) {
    return rpcErrorResponse(
      configResult.error,
      "โหลดการตั้งค่า Telegram ไม่สำเร็จ",
    );
  }
  if (!isJsonObject(configResult.data)) {
    console.error("Telegram badge config read returned an invalid payload");
    return errorResponse("โหลดการตั้งค่า Telegram ไม่สำเร็จ", 500);
  }
  const publicPayload = toPublicTelegramConfig(configResult.data);
  if (!publicPayload) {
    console.error("Telegram badge config read returned an invalid payload");
    return errorResponse("โหลดการตั้งค่า Telegram ไม่สำเร็จ", 500);
  }
  return NextResponse.json(publicPayload, { headers: NO_STORE_HEADERS });
}

export async function PUT(request: NextRequest) {
  const authCheck = await requireSystemManager(request);
  if (!authCheck.ok) return managementAuthFailure(authCheck.response);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("ข้อมูลการตั้งค่าไม่ถูกต้อง", 400);
  }
  if (!isJsonObject(body)) {
    return errorResponse("ข้อมูลการตั้งค่าไม่ถูกต้อง", 400);
  }

  const enabled = body.enabled;
  if (typeof body.chatId !== "string") {
    return errorResponse("Chat ID ไม่ถูกต้อง", 400);
  }
  if (body.botToken !== undefined && typeof body.botToken !== "string") {
    return errorResponse("Bot Token ไม่ถูกต้อง", 400);
  }
  const chatId = body.chatId.trim();
  const startTime = body.startTime;
  const endTime = body.endTime;
  const intervalMinutes = body.intervalMinutes;
  const botToken = body.botToken?.trim() ?? "";
  const rawKeys = body.enabledBadgeKeys;

  if (typeof enabled !== "boolean") {
    return errorResponse("สถานะเปิดใช้งานไม่ถูกต้อง", 400);
  }
  if (
    typeof startTime !== "string" ||
    !TIME_PATTERN.test(startTime) ||
    typeof endTime !== "string" ||
    !TIME_PATTERN.test(endTime) ||
    startTime >= endTime
  ) {
    return errorResponse("เวลาเริ่มต้องน้อยกว่าเวลาสิ้นสุดภายในวันเดียวกัน", 400);
  }
  if (
    typeof intervalMinutes !== "number" ||
    !Number.isInteger(intervalMinutes) ||
    intervalMinutes < 10 ||
    intervalMinutes > 240
  ) {
    return errorResponse("ระยะห่างต้องอยู่ระหว่าง 10 ถึง 240 นาที", 400);
  }
  if (
    !Array.isArray(rawKeys)
    || !rawKeys.every(
      (key): key is string =>
        typeof key === "string" && BADGE_KEY_PATTERN.test(key),
    )
  ) {
    return errorResponse("ประเภท Badge ไม่ถูกต้อง", 400);
  }
  if (enabled && chatId.length === 0) {
    return errorResponse("กรุณาระบุ Chat ID", 400);
  }
  if (chatId.length > 128 || botToken.length > 256) {
    return errorResponse("ข้อมูล Telegram ยาวเกินกำหนด", 400);
  }

  let result;
  try {
    result = await authCheck.supabase.rpc(
      "save_telegram_badge_config",
      {
        payload: {
          enabled,
          chatId,
          startTime,
          endTime,
          intervalMinutes,
          enabledBadgeKeys: [...new Set(rawKeys)],
          ...(botToken ? { botToken } : {}),
        },
      },
    );
  } catch (error) {
    console.error("Telegram badge config save failed", summarizeUpstreamError(error));
    return errorResponse("บันทึกการตั้งค่า Telegram ไม่สำเร็จ", 500);
  }

  if (result.error) {
    return rpcErrorResponse(
      result.error,
      "บันทึกการตั้งค่า Telegram ไม่สำเร็จ",
    );
  }
  const publicPayload = toPublicTelegramConfig(result.data);
  if (!publicPayload) {
    console.error("Telegram badge config save returned an invalid payload");
    return errorResponse("บันทึกการตั้งค่า Telegram ไม่สำเร็จ", 500);
  }
  return NextResponse.json(publicPayload, { headers: NO_STORE_HEADERS });
}
