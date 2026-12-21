import { isIsoTimestamp, isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";
type ApprovalCounts = { all: number; create: number; update: number; delete: number };
type ApproverSummary = { id: string; name: string; total: number; create: number; update: number; delete: number; latestAt: string };
type ApproverHistory = {
  retentionDays: number; availableFrom: string; availableTo: string; totalPeople: number; totalRows: number;
  totals: ApprovalCounts; actor: ApproverSummary | null; people: ApproverSummary[];
  locations: Array<{ id: string; name: string }>;
  rows: Array<{ id: string; approvedAt: string; operation: "create" | "update" | "delete"; locationId: string; locationName: string; actorName: string; billNo: string }>;
};
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const date = (n: unknown): n is string => typeof n === "string" && isIsoTimestamp(`${n}T00:00:00Z`);
function summary(n: unknown): n is ApproverSummary {
  return isJsonObject(n) && isUuid(n.id) && typeof n.name === "string" && count(n.total) && count(n.create)
    && count(n.update) && count(n.delete) && n.total === n.create + n.update + n.delete && isIsoTimestamp(n.latestAt);
}
type HistoryRequest = { page: number; actor: string | null; locationId: string | null; date: string | null; action: string };

export function isApproverHistory(n: unknown, request?: HistoryRequest): n is ApproverHistory {
  if (!isJsonObject(n) || !count(n.retentionDays) || n.retentionDays < 1 || n.retentionDays > 365
      || !date(n.availableFrom) || !date(n.availableTo) || n.availableFrom > n.availableTo
      || !count(n.totalPeople) || !count(n.totalRows) || !isJsonObject(n.totals)
      || !count(n.totals.all) || !count(n.totals.create) || !count(n.totals.update) || !count(n.totals.delete)
      || n.totals.all !== n.totals.create + n.totals.update + n.totals.delete
      || !(n.actor === null || summary(n.actor)) || !Array.isArray(n.people) || n.people.length > 10 || !n.people.every(summary)
      || new Set(n.people.map(p => p.id.toLowerCase())).size !== n.people.length
      || !Array.isArray(n.locations) || !n.locations.every(l => isJsonObject(l) && isUuid(l.id) && typeof l.name === "string")
      || new Set(n.locations.map(l => l.id.toLowerCase())).size !== n.locations.length
      || !Array.isArray(n.rows) || n.rows.length > 10) return false;
  const people = n.people;
  if (!people.every((p, i) => i === 0 || people[i - 1].total >= p.total)) return false;
  if (n.totalPeople > n.totals.all || people.length > n.totalPeople || n.rows.length > n.totalRows
      || (n.actor === null ? n.totalRows !== 0 : people.length !== 0 || n.totalRows > n.actor.total)) return false;
  if (request) {
    // An actor can disappear when the selected branch or retention window changes.
    if (n.actor && !sameUuid(n.actor.id, request.actor)) return false;
    const total = request.actor ? n.totalRows : n.totalPeople;
    const expected = Math.min(10, Math.max(0, total - (request.page - 1) * 10));
    if (request.actor ? people.length !== 0 || n.rows.length !== expected : people.length !== expected) return false;
    if (request.date && (request.date < n.availableFrom || request.date > n.availableTo)) return false;
  }
  const start = Date.parse(`${request?.date || n.availableFrom}T00:00:00+07:00`);
  const end = Date.parse(`${request?.date || n.availableTo}T00:00:00+07:00`) + 86_400_000;
  const inRange = (timestamp: string) => {
    const time = Date.parse(timestamp);
    return time >= start && time < end;
  };
  if ((n.actor && !inRange(n.actor.latestAt)) || !people.every(p => inRange(p.latestAt))) return false;
  return n.rows.every(r => isJsonObject(r) && isUuid(r.id) && isUuid(r.locationId) && isIsoTimestamp(r.approvedAt)
    && inRange(r.approvedAt) && (!request?.locationId || sameUuid(r.locationId, request.locationId))
    && typeof r.operation === "string" && ["create", "update", "delete"].includes(r.operation)
    && (!request || request.action === "all" || r.operation === request.action)
    && ["locationName", "actorName", "billNo"].every(k => typeof r[k] === "string"))
    && new Set(n.rows.map(r => r.id.toLowerCase())).size === n.rows.length;
}
