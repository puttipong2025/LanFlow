import {
  isNonNegativeNumeric12Scale2,
  isNonNegativePostgresInteger,
  isIsoTimestamp,
  isJsonObject,
  isSafePositiveInteger,
  isUuid,
} from "@/lib/validation/primitives";

type GroupBody = {
  locationIds?: unknown;
  editWindowMinutes?: unknown;
  priceAllowance?: unknown;
  revisionNo?: unknown;
  sourceGroupRevisions?: unknown;
};

function canonicalUuid(value: string) {
  return value.toLowerCase();
}

function isUuidArray(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.every(isUuid)
    && new Set(value.map(canonicalUuid)).size === value.length;
}

function haveSameValues(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  const rightValues = new Set(right.map(canonicalUuid));
  return left.every((value) => rightValues.has(canonicalUuid(value)));
}

function isCurrentOrNextRevision(actual: unknown, expected: number) {
  return actual === expected
    || (expected < Number.MAX_SAFE_INTEGER && actual === expected + 1);
}

function isNullableString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function isNullableDateString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || isIsoTimestamp(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowedKeys: readonly string[]) {
  return Object.keys(value).every((key) => allowedKeys.includes(key));
}

export function isEffectiveRubberApprovalSettings(
  value: unknown,
  expectedLocationId: string,
  expectedDateRule?: boolean,
): value is Record<string, unknown> {
  if (!isJsonObject(value)
      || !hasOnlyKeys(value, [
        "locationId", "groupId", "ruleSource", "editWindowMinutes", "centralPrice",
        "priceAllowance", "effectivePriceCap", "priceRuleRevision",
        "nonCurrentDateRequiresApproval", "updatedByName", "updatedByPhone", "updatedAt",
      ])
      || !isUuid(value.locationId)
      || !isNonNegativePostgresInteger(value.editWindowMinutes)
      || !isNonNegativeNumeric12Scale2(value.centralPrice)
      || value.centralPrice === 0
      || !isNonNegativeNumeric12Scale2(value.priceAllowance)
      || !isNonNegativeNumeric12Scale2(value.effectivePriceCap)
      || !isSafePositiveInteger(value.priceRuleRevision)
      || typeof value.nonCurrentDateRequiresApproval !== "boolean"
      || !isNullableString(value.updatedByName)
      || !isNullableString(value.updatedByPhone)
      || !isNullableDateString(value.updatedAt)) {
    return false;
  }
  const hasValidSource = (value.ruleSource === "ungrouped" && value.groupId === null)
    || (value.ruleSource === "group" && isUuid(value.groupId));
  return canonicalUuid(value.locationId) === canonicalUuid(expectedLocationId)
    && hasValidSource
    && (expectedDateRule === undefined
      || value.nonCurrentDateRequiresApproval === expectedDateRule)
    && Math.round(value.centralPrice * 100) + Math.round(value.priceAllowance * 100)
      === Math.round(value.effectivePriceCap * 100);
}

function isRubberApprovalGroup(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value)
    && hasOnlyKeys(value, [
      "id", "locationIds", "editWindowMinutes", "priceAllowance",
      "priceAllowanceAutoResetLocked", "revisionNo", "updatedByName", "updatedByPhone",
      "updatedAt",
    ])
    && isUuid(value.id)
    && isUuidArray(value.locationIds)
    && value.locationIds.length > 0
    && isNonNegativePostgresInteger(value.editWindowMinutes)
    && isNonNegativeNumeric12Scale2(value.priceAllowance)
    && typeof value.priceAllowanceAutoResetLocked === "boolean"
    && isSafePositiveInteger(value.revisionNo)
    && isNullableString(value.updatedByName)
    && isNullableString(value.updatedByPhone)
    && isIsoTimestamp(value.updatedAt);
}

function isRubberCentralPrice(value: unknown, allowUnconfigured = false): value is Record<string, unknown> {
  return isJsonObject(value)
    && hasOnlyKeys(value, ["value", "revision", "updatedByName", "updatedByPhone", "updatedAt"])
    && isNonNegativeNumeric12Scale2(value.value)
    && (value.value > 0 || allowUnconfigured)
    && isSafePositiveInteger(value.revision)
    && typeof value.updatedByName === "string"
    && isNullableString(value.updatedByPhone)
    && isIsoTimestamp(value.updatedAt);
}

function isRubberUngroupedDefaults(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value)
    && hasOnlyKeys(value, [
      "locationIds", "editWindowMinutes", "priceAllowance", "priceAllowanceAutoResetLocked",
      "revision", "updatedByName", "updatedByPhone", "updatedAt",
    ])
    && isUuidArray(value.locationIds)
    && isNonNegativePostgresInteger(value.editWindowMinutes)
    && isNonNegativeNumeric12Scale2(value.priceAllowance)
    && typeof value.priceAllowanceAutoResetLocked === "boolean"
    && isSafePositiveInteger(value.revision)
    && typeof value.updatedByName === "string"
    && isNullableString(value.updatedByPhone)
    && isIsoTimestamp(value.updatedAt);
}

function isRubberMaxPriceAllowanceSetting(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value)
    && hasOnlyKeys(value, ["value", "updatedByName", "updatedByPhone", "updatedAt"])
    && isNonNegativeNumeric12Scale2(value.value)
    && typeof value.updatedByName === "string"
    && isNullableString(value.updatedByPhone)
    && isIsoTimestamp(value.updatedAt);
}

function isRubberMaxPriceAllowanceConflict(
  value: unknown,
  expectedValue: number,
): value is Record<string, unknown> {
  if (!isJsonObject(value)
      || !hasOnlyKeys(
        value,
        value.scope === "group"
          ? ["scope", "groupId", "locationIds", "allowance"]
          : ["scope", "locationIds", "allowance"],
      )
      || (value.scope !== "group" && value.scope !== "ungrouped")
      || !isUuidArray(value.locationIds)
      || !isNonNegativeNumeric12Scale2(value.allowance)
      || value.allowance <= expectedValue) {
    return false;
  }
  return value.scope === "ungrouped"
    ? value.groupId === undefined
    : isUuid(value.groupId) && value.locationIds.length > 0;
}

export function isRubberMaxPriceAllowanceSaveResult(
  value: unknown,
  expectedValue: number,
  previousValue: number,
): value is Record<string, unknown> {
  if (!isJsonObject(value)) return false;
  if (value.status === "saved" || value.status === "unchanged") {
    return hasOnlyKeys(value, ["status", "setting"])
      && isRubberMaxPriceAllowanceSetting(value.setting)
      && value.setting.value === expectedValue
      && (value.status === "unchanged") === (expectedValue === previousValue);
  }
  if (value.status === "conflict") {
    if (!hasOnlyKeys(value, ["status", "code", "errorMessage", "conflicts"])
      || typeof value.errorMessage !== "string"
      || value.errorMessage.length === 0
      || !Array.isArray(value.conflicts)
      || !value.conflicts.every((conflict) => (
        isRubberMaxPriceAllowanceConflict(conflict, expectedValue)
      ))) {
      return false;
    }
    return value.code === "RUBBER_ALLOWANCE_STALE"
      ? value.conflicts.length === 0
      : value.code === "RUBBER_ALLOWANCE_LIMIT_TOO_LOW"
        && value.conflicts.length > 0;
  }
  return false;
}

export function isRubberPriceAllowanceAutoResetSaveResult(
  value: unknown,
  expectedEnabled: boolean,
  previousEnabled: boolean,
): value is Record<string, unknown> {
  return isJsonObject(value)
    && (value.status === "saved" || value.status === "unchanged")
    && Object.keys(value).every((key) => ["status", "enabled"].includes(key))
    && typeof value.enabled === "boolean"
    && value.enabled === expectedEnabled
    && (value.status === "unchanged") === (expectedEnabled === previousEnabled);
}

export function isRubberPriceAllowanceAutoResetLockSaveResult(
  value: unknown,
  expected: {
    scope: "group" | "ungrouped";
    groupId?: string;
    locked: boolean;
    previousLocked: boolean;
  },
): value is Record<string, unknown> {
  if (!isJsonObject(value)
      || (value.status !== "saved" && value.status !== "unchanged")
      || value.scope !== expected.scope
      || value.locked !== expected.locked
      || (value.status === "unchanged") !== (expected.locked === expected.previousLocked)) {
    return false;
  }
  if (expected.scope === "group") {
    return Object.keys(value).every(
      (key) => ["status", "scope", "groupId", "locked"].includes(key),
    )
      && isUuid(value.groupId)
      && expected.groupId !== undefined
      && canonicalUuid(value.groupId) === canonicalUuid(expected.groupId);
  }
  return Object.keys(value).every(
    (key) => ["status", "scope", "locked"].includes(key),
  ) && value.groupId === undefined;
}

export function isRubberApprovalGroupsResult(
  value: unknown,
  expected?: {
    centralPrice?: { value: number; revision: number };
    ungroupedDefaults?: {
      editWindowMinutes?: number;
      priceAllowance: number;
      revision: number;
    };
  },
  allowUnconfigured = false,
): value is Record<string, unknown> {
  if (!isJsonObject(value)
      || !hasOnlyKeys(value, [
        "groups", "availableLocationIds", "centralPrice", "ungroupedDefaults",
        "maxPriceAllowance", "priceAllowanceAutoResetEnabled",
      ])
      || !Array.isArray(value.groups)
      || !value.groups.every(isRubberApprovalGroup)
      || !isUuidArray(value.availableLocationIds)
      || !isRubberCentralPrice(value.centralPrice, allowUnconfigured)
      || !isRubberUngroupedDefaults(value.ungroupedDefaults)
      || !isRubberMaxPriceAllowanceSetting(value.maxPriceAllowance)
      || typeof value.priceAllowanceAutoResetEnabled !== "boolean") {
    return false;
  }

  const maxPriceAllowance = value.maxPriceAllowance.value as number;
  const maximumEffectivePrice = Number((
    (value.centralPrice.value as number) + maxPriceAllowance
  ).toFixed(2));
  const groupIds = value.groups.map((group) => canonicalUuid(group.id as string));
  const groupedLocationIds = value.groups.flatMap(
    (group) => (group.locationIds as string[]).map(canonicalUuid),
  );
  const partitionLocationIds = [
    ...groupedLocationIds,
    ...value.availableLocationIds.map(canonicalUuid),
  ];
  return haveSameValues(
    value.availableLocationIds,
    value.ungroupedDefaults.locationIds as string[],
  )
    && new Set(groupIds).size === groupIds.length
    && new Set(partitionLocationIds).size === partitionLocationIds.length
    && isNonNegativeNumeric12Scale2(maximumEffectivePrice)
    && (expected?.centralPrice === undefined
      || (value.centralPrice.value === expected.centralPrice.value
        && isCurrentOrNextRevision(
          value.centralPrice.revision,
          expected.centralPrice.revision,
        )))
    && (expected?.ungroupedDefaults === undefined
      || ((expected.ungroupedDefaults.editWindowMinutes === undefined || value.ungroupedDefaults.editWindowMinutes === expected.ungroupedDefaults.editWindowMinutes)
        && value.ungroupedDefaults.priceAllowance === expected.ungroupedDefaults.priceAllowance
        && isCurrentOrNextRevision(
          value.ungroupedDefaults.revision,
          expected.ungroupedDefaults.revision,
        )))
    && (value.ungroupedDefaults.priceAllowance as number) <= maxPriceAllowance
    && value.groups.every(
      (group) => (group.priceAllowance as number) <= maxPriceAllowance,
    );
}

export function isRubberApprovalGroupMutationResult(
  value: unknown,
  expected: {
    locationIds: string[];
    editWindowMinutes?: number;
    priceAllowance: number;
    groupId?: string;
    revisionNo?: number;
  },
): value is Record<string, unknown> {
  if (!isJsonObject(value)
      || !hasOnlyKeys(value, ["group", "affectedLocationIds"])
      || !isRubberApprovalGroup(value.group)
      || !isUuidArray(value.affectedLocationIds)) {
    return false;
  }
  const actualRevision = value.group.revisionNo as number;
  const affectedLocationIds = value.affectedLocationIds as string[];
  const affectedLocationValues = new Set(affectedLocationIds.map(canonicalUuid));
  const hasValidAffectedLocations = expected.revisionNo === undefined
    ? haveSameValues(affectedLocationIds, expected.locationIds)
    : actualRevision === expected.revisionNo
      ? affectedLocationIds.length === 0
      : expected.locationIds.every(
        (locationId) => affectedLocationValues.has(canonicalUuid(locationId)),
      );
  return (expected.groupId === undefined
      || canonicalUuid(value.group.id as string) === canonicalUuid(expected.groupId))
    && haveSameValues(value.group.locationIds as string[], expected.locationIds)
    && (expected.editWindowMinutes === undefined || value.group.editWindowMinutes === expected.editWindowMinutes)
    && value.group.priceAllowance === expected.priceAllowance
    && hasValidAffectedLocations
    && (expected.revisionNo === undefined
      ? actualRevision === 1
      : isCurrentOrNextRevision(actualRevision, expected.revisionNo));
}

export function isRubberApprovalGroupDeleteResult(value: unknown): value is Record<string, unknown> {
  return isJsonObject(value)
    && hasOnlyKeys(value, ["success", "releasedLocationIds"])
    && value.success === true
    && isUuidArray(value.releasedLocationIds)
    && value.releasedLocationIds.length > 0;
}

export function parseRubberApprovalGroupBody(body: GroupBody) {
  if (!Array.isArray(body.locationIds) || body.locationIds.length === 0
      || !body.locationIds.every(isUuid)
      || new Set(body.locationIds.map(canonicalUuid)).size !== body.locationIds.length) {
    return { errorMessage: "ต้องเลือกสาขาอย่างน้อยหนึ่งสาขาและห้ามซ้ำ" } as const;
  }
  if (body.editWindowMinutes !== undefined && !isNonNegativePostgresInteger(body.editWindowMinutes)) {
    return { errorMessage: "จำนวนนาทีต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป" } as const;
  }
  const priceAllowance = body.priceAllowance === null ? 0 : body.priceAllowance;
  if (
    !isNonNegativeNumeric12Scale2(priceAllowance)
  ) {
    return { errorMessage: "ส่วนต่างราคาต้องไม่ติดลบและมีทศนิยมไม่เกิน 2 ตำแหน่ง" } as const;
  }
  if (body.revisionNo !== undefined && (
    !isSafePositiveInteger(body.revisionNo)
  )) {
    return { errorMessage: "revision ของกลุ่มไม่ถูกต้อง" } as const;
  }
  const sourceGroupRevisions = body.sourceGroupRevisions ?? {};
  const sourceRevisionEntries = isJsonObject(sourceGroupRevisions)
    ? Object.entries(sourceGroupRevisions)
    : [];
  if (!isJsonObject(sourceGroupRevisions) || sourceRevisionEntries.some(
    ([groupId, revision]) => !isUuid(groupId) || !isSafePositiveInteger(revision),
  ) || new Set(sourceRevisionEntries.map(([groupId]) => canonicalUuid(groupId))).size
      !== sourceRevisionEntries.length
  ) {
    return { errorMessage: "revision ของกลุ่มต้นทางไม่ถูกต้อง" } as const;
  }
  return {
    value: {
      locationIds: (body.locationIds as string[]).map(canonicalUuid),
      editWindowMinutes: body.editWindowMinutes === undefined ? undefined : Number(body.editWindowMinutes),
      priceAllowance,
      revisionNo: body.revisionNo === undefined ? undefined : Number(body.revisionNo),
      sourceGroupRevisions: Object.fromEntries(sourceRevisionEntries.map(
        ([groupId, revision]) => [canonicalUuid(groupId), Number(revision)],
      )) as Record<string, number>,
    },
  } as const;
}
