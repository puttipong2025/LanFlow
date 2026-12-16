import { expect, test } from "@playwright/test";
import { loadSourceModule } from "./helpers/load-source-module";

test("cancellation settles while the optional font chunk is still loading", async () => {
  let reached!: () => void;
  const imported = new Promise<void>(resolve => { reached = resolve; });
  let release!: (value: { laoReceiptFonts: () => Promise<string> }) => void;
  const pending = new Promise<{ laoReceiptFonts: () => Promise<string> }>(resolve => { release = resolve; });
  const dependencies = Object.defineProperty({}, "./receipt-fonts", { get() { reached(); return pending; } });
  const renderer = loadSourceModule<typeof import("../src/lib/rubber-bills/print-receipt")>(
    "src/lib/rubber-bills/print-receipt.ts", dependencies, { window: {}, document: {} },
  );
  const controller = new AbortController();
  const result = renderer.createReceiptPdfFile('<html lang="lo"><head></head><body></body></html>', "cancel.pdf", controller.signal)
    .then(() => "unexpected PDF", error => (error as Error).name);
  await imported;
  controller.abort();
  try {
    expect(await Promise.race([result, new Promise<string>(resolve => setTimeout(() => resolve("still waiting for chunk"), 200))])).toBe("AbortError");
  } finally {
    release({ laoReceiptFonts: async () => "" });
    await result;
  }
});
