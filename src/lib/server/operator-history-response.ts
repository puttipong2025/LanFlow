import { MONEY_HISTORY_ROUTES, type OperatorMoneyHistory } from "@/lib/operator-money-history";
import { isJsonObject, isUuid, sameUuid } from "@/lib/validation/primitives";
import { validDashboardMoneyHistory } from "@/lib/server/dashboard-response";
import type { DashboardMoneyHistoryAction } from "@/types/dashboard";

type RawOperatorHistory = Omit<OperatorMoneyHistory, "nextCursor"> & {
  nextCursor: { at: string; id: string } | null;
};
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

type HistorySelection = {
  date: string | null;
  action: DashboardMoneyHistoryAction;
  page: number | null;
  locationId: string | null;
  route: string | null;
};

export function isOperatorHistoryResponse(value: unknown, selection: HistorySelection): value is RawOperatorHistory {
  if (!isJsonObject(value) || !Array.isArray(value.rows)) return false;
  const { actors, locations, routes, rows } = value;
  if (!validDashboardMoneyHistory(value, selection.date, selection.action, selection.page)) return false;
  if (!Array.isArray(actors) || !actors.every((actor) => isJsonObject(actor)
    && (actor.key === "unknown" || isUuid(actor.key)) && typeof actor.name === "string")) return false;
  if (!Array.isArray(locations) || !locations.every((item) => isJsonObject(item)
    && isUuid(item.key) && typeof item.name === "string" && count(item.count))) return false;
  if (!Array.isArray(routes) || !routes.every((item) => isJsonObject(item)
    && typeof item.key === "string" && Object.hasOwn(MONEY_HISTORY_ROUTES, item.key) && count(item.count))) return false;
  return rows.every((row: unknown) => isJsonObject(row)
    && isUuid(row.locationId) && typeof row.locationName === "string"
    && typeof row.route === "string" && Object.hasOwn(MONEY_HISTORY_ROUTES, row.route)
    && (!selection.locationId || sameUuid(row.locationId, selection.locationId))
    && (!selection.route || row.route === selection.route));
}
