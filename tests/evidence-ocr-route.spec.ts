import { expect, test } from "@playwright/test";
import { parseOcrModelResponse } from "../src/lib/server/weight-evidence";
import { loadSourceModule } from "./helpers/load-source-module";

for (const [confidence, status] of [
  ["high", "readable"], ["low", "confirmed_unreadable"], [["high"], "invalid_response"],
  [["low"], "invalid_response"], [null, "invalid_response"], [0, "invalid_response"],
] as const) {
  test(`evidence OCR treats confidence ${JSON.stringify(confidence)} as ${status}`, () => {
    const result = parseOcrModelResponse(JSON.stringify({ values: [123.45], confidence }));
    expect(result.status).toBe(status);
    if (status !== "readable") expect(result).not.toHaveProperty("weight");
  });
}

const validProviderBody = { choices: [{ message: { content: '{"values":[123.45],"confidence":"high"}' } }] };

function request(signal?: AbortSignal) {
  const form = new FormData();
  form.set("image", new File([new Uint8Array([0xff, 0xd8, 0xff])], "display.jpg", { type: "image/jpeg" }));
  return new Request("http://local/ocr", { method: "POST", body: form, signal });
}

function loadRoute(fetch: (url: string, init?: RequestInit) => Promise<Response>, authorized = true) {
  return loadSourceModule<typeof import("../src/app/api/lanflow/evidence/ocr/route")>(
    "src/app/api/lanflow/evidence/ocr/route.ts", {
      "@/lib/server/auth": { requireAuth: async () => authorized ? { ok: true }
        : { ok: false, response: Response.json({ error: "denied" }, { status: 401 }) } },
    }, { fetch, process: { env: { OPENROUTER_API_KEY: "fixture", OPENROUTER_MODEL: "fixture-model" } } },
  );
}

test("evidence OCR propagates caller cancellation to the provider request", async () => {
  const controller = new AbortController();
  let started: () => void = () => {};
  const providerStarted = new Promise<void>(resolve => { started = resolve; });
  let finish: () => void = () => {};
  let providerCancelled = false;
  const route = loadRoute(async (_url, init) => {
    const response = new Promise<Response>((resolve, reject) => {
      finish = () => resolve(Response.json(validProviderBody));
      const abort = () => { providerCancelled = true; reject(new Error("provider cancelled")); };
      if (init?.signal?.aborted) abort(); else init?.signal?.addEventListener("abort", abort, { once: true });
    });
    started();
    return response;
  });
  const pending = route.POST(request(controller.signal));
  await providerStarted;
  controller.abort();
  finish();
  const response = await pending;
  expect(providerCancelled).toBe(true);
  expect(response.status).toBe(503);
  expect((await response.json()).error.retryable).toBe(true);
});

test("an already-cancelled evidence OCR request cannot complete a provider call", async () => {
  const controller = new AbortController();
  controller.abort();
  let completed = 0;
  const route = loadRoute(async (_url, init) => {
    if (init?.signal?.aborted) throw new Error("provider cancelled");
    completed++;
    return Response.json(validProviderBody);
  });
  const response = await route.POST(request(controller.signal));
  expect(completed).toBe(0);
  expect(response.status).toBe(503);
});

test("normal evidence OCR preserves its canonical successful response", async () => {
  const route = loadRoute(async () => Response.json(validProviderBody));
  const response = await route.POST(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "readable", weight: 123.45 });
});

test("unauthorized evidence OCR never contacts the provider", async () => {
  let calls = 0;
  const route = loadRoute(async () => { calls++; return Response.json(validProviderBody); }, false);
  expect((await route.POST(request())).status).toBe(401);
  expect(calls).toBe(0);
});
