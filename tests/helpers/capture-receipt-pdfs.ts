import { expect, type BrowserContext } from '@playwright/test';

// Headless Chromium lacks the OS share sheet. Capture its File boundary while
// retaining the real receipt renderer, fonts and PDF bytes.
export async function captureReceiptPdfs(context: BrowserContext) {
  const files: Array<{ name: string; bytes: Buffer }> = [];
  await context.exposeFunction('captureReceiptPdf', (name: string, bytes: number[]) => {
    const pdf = Buffer.from(bytes);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    files.push({ name, bytes: pdf });
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => {
      const file = data.files![0];
      await Reflect.get(window, 'captureReceiptPdf')(file.name, Array.from(new Uint8Array(await file.arrayBuffer())));
    } });
  });
  return files;
}
