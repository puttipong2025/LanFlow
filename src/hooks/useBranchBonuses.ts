"use client";

import { assertApiResponse, authFetchJson } from "@/lib/auth-fetch";

const baseUrl = "/api/lanflow/branch-bonuses";

export async function fetchBonus<T>(body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await authFetchJson(baseUrl, "POST", body, { cache: "no-store", signal });
  await assertApiResponse(response);
  return response.json() as Promise<T>;
}
