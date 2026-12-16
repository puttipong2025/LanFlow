# Lao PDF experiment ledger

Scope: PDF language, font rendering, dates and sharing only. Synthetic data throughout.

## 2026-12-16 — Font reproduction

- Repro: `npx playwright test --config=playwright.ui-smoke.config.ts lao-receipt-font-browser`. Before implementation two failures: no font assets requested/embedded; a login HTML response still produced a PDF. Pre-aborted generation already passed.
- Trace: `receiptCanvas` writes HTML, waits for document fonts, serializes CSS into SVG, then draws the image to canvas. No Lao font is declared or fetched. Request capture and the canvas SVG probe give a deterministic differential without touching business state.
- Ranked hypotheses: (1) no embedded font declaration; (2) a font exists only in the outer document and is lost during SVG serialization; (3) a successful HTTP response contains login HTML instead of font bytes; (4) clipping is caused by measurement before fonts load.
- Disproof first: the old path still succeeded when every font URL returned login HTML, and requested no fonts. This rules out HTTP routing as the sole initial cause. The SVG probe checks actual embedded data rather than assuming that document font readiness is enough.
- Minimal change: declare and embed local Lao/Thai faces only for `lang="lo"`, validate TTF bytes, bound fetch duration, await fonts before measurement, and preserve the Thai path. Add exact anonymous middleware exceptions for the shipped Lao font/license.
- Focused font verification: three browser cases passed after implementation (`output/lao-font-green.log`).

## 2026-12-16 — Unused font face is not a load failure

- Repro: `lao-receipt-browser.spec.ts` succeeds for the first receipt but rejects another otherwise-valid document; an isolated all-Lao queue reproduces the same failure.
- Debugger: Chromium CDP paused in `receiptCanvas` at the font status guard. Lao regular/variable and Thai regular were loaded; Thai bold was `unloaded`, not `error`.
- Ranked hypotheses: (1) unused bold face is rejected by an overly strict guard; (2) font bytes are invalid; (3) readiness resolves before a required face loads. Disproof first: all font URLs returned valid local TTF bytes, and the debugger showed the used Lao face loaded. Documents using bold Thai already passed, ruling out a broken font file.
- Minimal correction: reject faces in `error` state after `fonts.ready`; an unused face may remain unloaded. The normal browser font lifecycle remains responsible for loading used faces before measurement.
- Test harness correction: outer-window `Document.prototype.write` cannot observe an iframe's separate realm; inspect the iframe at the canvas handoff instead. The empty probe was not missing production font embedding.
- After correction all seven real-document cases and three font cases passed within the focused six-test run, including existing FSC regression (`output/lao-browser-focused.log`). PDF pages were rendered back to PNG with Poppler and inspected.

## 2026-12-16 — Queue harness needs a trustworthy origin

- Repro: appointment UI could not reach the name field; page snapshot showed its existing “browser cannot safely reserve a queue number” message. Other UI sharing cases passed.
- Trace: `selectWaitTime` calls `requireLockManager`; plain HTTP on an invented hostname has no `navigator.locks`. This is a harness origin limitation, not a language failure.
- Differential/disproof: the custom queue and receipt renderer succeeded on that origin, while the appointment correctly failed its capability check before making a ticket. Use loopback HTTP, which Chromium treats as trustworthy, rather than mocking Web Locks or weakening the production guard.
- Build checks: first full verify caught an own preview script's reserved `module` variable; renamed it. A subsequent typecheck caught missing nullable fields in the synthetic queue fixture; added the actual required fields. Production source typecheck/source-size checks passed before the auth-outage stage.
- Loopback harness rerun: all four actual-component/hook UI cases passed, including cancel/reuse of the appointment number and owner/branch change during an active font request. Whole UI smoke subsequently passed 84 tests.

## 2026-12-16 — PDF dependency placement and bundle budget

- Repro: full verify passed 2,438 isolated tests (two existing skips), build and service-worker checks, but the Time/Payroll sentinel chunk measured 130,927 raw / 31,566 gzip bytes, over the existing 128,011 / 29,467 limits. Initial route stayed under 320 KiB.
- Ranked hypotheses: (1) optional Lao code changed PDF dependency placement; (2) font code was bundled directly into Payroll; (3) the current HEAD already exceeded its budget. Disproof first: the Payroll chunk contained no Lao/font loader strings; an independent detached HEAD checkout built with the same dependencies/settings passed at 122.9 KiB raw / 28.8 KiB gzip. Thus this is a grouping regression, not a pre-existing failure or direct Lao copy in Payroll.
- Module trace: inspect generated chunk registration objects without executing their modules. The Payroll body stayed essentially unchanged; `src/lib/pdf/searchable-a4.ts` (4,786 minified characters) moved from a separate shared PDF chunk into the Payroll sentinel chunk and was duplicated with another chunk.
- Minimal experiment: keep the generic image-PDF engine small and move optional Lao font embedding into `receipt-fonts.ts`, imported only for a Lao document. Retain all bundle limits. Browser-only harnesses bundle the new boundary explicitly; no production code is mocked. Rebuild and budget results determine whether this changes the grouping as intended.
- Result: rebuild restored the Payroll sentinel chunk to 122.9 KiB raw / 28.8 KiB gzip; initial route 315.8/320 KiB. Both unchanged limits passed (`output/lao-build-final.log`, `output/lao-budget-final.log`). Focused UI/render/cash-share regression passed 27/27 and the new production Workbox cache passed the offline test again (`output/lao-pwa-final.log`).
- Final gate: full `npm run verify` passed again after the split, including 2,438 isolated tests/two existing skips, lint/types/source-size/import/auth-outage/build/SW/bundle. Full UI smoke passed 84/84. Logs: `output/lao-verify-final.log`, `output/lao-ui-smoke-final.log`. No bundle thresholds or Payroll source were changed.
