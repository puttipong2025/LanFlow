import { assertApiResponse, authFetch, authFetchJson } from "@/lib/auth-fetch";
import { isJsonObject, isUuid } from "@/lib/validation/primitives";
import { parseIndividualBonus } from "./individual-input";
import type { IndividualBonusInput, IndividualBonusIntent } from "@/types/individual-bonus";

const url = "/api/lanflow/branch-bonuses";
export async function readIndividualBonus<T>(params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const response = await authFetch(`${url}?${new URLSearchParams({ model: "individual", ...params })}`, { cache: "no-store", signal });
  await assertApiResponse(response); return response.json();
}
export async function writeIndividualBonus<T>(body: Record<string, unknown>): Promise<T> {
  const response = await authFetchJson(url, "POST", { model: "individual", ...body }, { cache: "no-store" });
  await assertApiResponse(response); return response.json();
}
const intentKey = (actor: string) => `lanflow:individual-bonus:${actor}`;
export function pendingIndividualBonus(actor: string): IndividualBonusIntent | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(intentKey(actor)) ?? "null");
    if (!isJsonObject(value) || !isUuid(value.id) || typeof value.expected !== "string" || !/^[a-f0-9]{32}$/.test(value.expected)) return null;
    const input = parseIndividualBonus(value.input);
    return input ? { id: value.id, expected: value.expected, input } : null;
  } catch { return null; }
}
export function saveIndividualIntent(actor: string, intent: IndividualBonusIntent | null) {
  if (intent) localStorage.setItem(intentKey(actor), JSON.stringify(intent));
  else localStorage.removeItem(intentKey(actor));
}
export function readIndividualDraft(actor: string): IndividualBonusInput | null {
  try { return parseIndividualBonus(JSON.parse(sessionStorage.getItem(`${intentKey(actor)}:draft`) ?? "null")); }
  catch { return null; }
}
export function saveIndividualDraft(actor: string, input: IndividualBonusInput | null) {
  if (input) sessionStorage.setItem(`${intentKey(actor)}:draft`, JSON.stringify(input));
  else sessionStorage.removeItem(`${intentKey(actor)}:draft`);
}
