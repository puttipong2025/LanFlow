import { isJsonObject } from "@/lib/validation/primitives";

type TimeTrackingActionRequest = {
  action: string;
  payload: Record<string, any>;
};

export async function readTimeTrackingActionRequest(
  request: Request,
): Promise<TimeTrackingActionRequest | null> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  if (!isJsonObject(body) || typeof body.action !== "string") return null;
  if (body.payload !== undefined && !isJsonObject(body.payload)) return null;
  return { action: body.action, payload: body.payload ?? {} };
}
