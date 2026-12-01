import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { execFileSync } from "node:child_process";
import { loadSourceModule } from "./helpers/load-source-module";

const { RubberAutoResetLockControl: Card, RubberAutoResetToggleControl: Toggle } = loadSourceModule<
  typeof import("../src/components/rubber-bills/RubberAutoResetLockControl")
>("src/components/rubber-bills/RubberAutoResetLockControl.tsx", {});
const noop = () => {};
const branches = ["สาขาทุ่งหวัง", "สาขานาหม่อม", "สาขาหาดใหญ่", "สาขาคลองหอยโข่ง", "สาขาที่มีชื่อยาวเพื่อทดสอบการขึ้นบรรทัดใหม่โดยไม่ซ่อนรายชื่อ"].map((name, i) => ({ id: String(i), name }));
let css = "";
test.beforeAll(() => {
  css = execFileSync(process.execPath, ["node_modules/tailwindcss/lib/cli.js", "--input", "src/app/globals.css", "--content", "src/components/rubber-bills/RubberAutoResetLockControl.tsx,tests/rubber-auto-reset-ui.spec.ts"], { encoding: "utf8" });
});

for (const width of [375, 1280]) {
  test(`reset scope cards show every branch and separate exemption from the global switch at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1100 });
    const card = (checked: boolean, autoResetEnabled: boolean) => createElement(Card, {
      title: "กลุ่ม 1", branches, priceAllowance: 3.5, checked, autoResetEnabled,
      disabled: false, canEdit: true, label: "ยกเว้นการรีเซ็ตกลุ่ม 1", testId: "scope-group", onChange: noop,
    });
    const html = (enabled: boolean) => renderToStaticMarkup(createElement("main", { className: "mx-auto max-w-3xl p-4" },
      createElement(Toggle, { checked: enabled, disabled: false, canEdit: true, error: null, onChange: noop }),
      card(false, enabled), createElement(Card, { title: "สาขาที่ยังไม่จัดกลุ่ม", branches: [], priceAllowance: 0,
        checked: true, autoResetEnabled: enabled, disabled: true, canEdit: false,
        label: "ยกเว้นการรีเซ็ตสาขาที่ยังไม่จัดกลุ่ม", testId: "scope-ungrouped", onChange: noop })));
    await page.setContent(`<style>${css}</style>${html(true)}`);
    const group = page.getByRole("article", { name: "กลุ่ม 1", exact: true });
    for (const branch of branches) await expect(group.getByText(branch.name, { exact: true })).toBeVisible();
    await expect(group.getByText("สาขาที่ใช้กฎนี้ · 5 สาขา")).toBeVisible();
    await expect(group.getByText("3.50 บาท/กก.", { exact: true })).toBeVisible();
    await expect(group.getByRole("checkbox", { name: /ยกเว้นการรีเซ็ตกลุ่ม 1/ })).not.toBeChecked();
    await expect(group.getByText("รีเซ็ตเมื่อครบ 24 ชั่วโมง", { exact: true })).toBeVisible();
    const ungrouped = page.getByRole("article", { name: "สาขาที่ยังไม่จัดกลุ่ม", exact: true });
    await expect(ungrouped.getByRole("checkbox")).toBeChecked();
    await expect(ungrouped.getByRole("checkbox")).toBeDisabled();
    await expect(ungrouped.getByText("ยกเว้นการรีเซ็ต", { exact: true })).toBeVisible();
    await expect(ungrouped.getByText(/ยังไม่มีสาขาที่ใช้ค่านี้/)).toBeVisible();
    for (const checkbox of await page.getByRole("checkbox").all()) {
      await expect(checkbox).toHaveCSS("width", "20px");
      await expect(checkbox).toHaveCSS("height", "20px");
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`reset-cards-${width}.png`), fullPage: true });
    await page.setContent(`<style>${css}</style>${html(false)}`);
    await expect(page.getByText("พักการรีเซ็ตตามกฎทั้งระบบ", { exact: true })).toBeVisible();
    await expect(page.getByRole("article", { name: "กลุ่ม 1", exact: true }).getByRole("checkbox")).toBeEnabled();
    await expect(page.getByRole("article", { name: "สาขาที่ยังไม่จัดกลุ่ม", exact: true }).getByText("ยกเว้นการรีเซ็ต", { exact: true })).toBeVisible();
  });
}
