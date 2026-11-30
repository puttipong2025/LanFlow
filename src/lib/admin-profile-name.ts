import { isJsonObject, isPostgresText, isUuid, sameUuid } from "@/lib/validation/primitives";

export function parseProfileName(value: unknown): string | null {
  if (typeof value !== "string" || !isPostgresText(value)) return null;
  const name = value.replace(/[\s\u001c-\u001f\u0085]+/g, " ").trim();
  if (!name || name.length > 200) return null;
  return Array.from(name).length <= 100 ? name : null;
}

export function isSelfNameUpdateResult(value: unknown, userId: string, expectedName: string): value is {
  id: string; name: string; auditId: string;
} {
  return isJsonObject(value) && sameUuid(value.id, userId)
    && value.name === expectedName && isUuid(value.auditId);
}
