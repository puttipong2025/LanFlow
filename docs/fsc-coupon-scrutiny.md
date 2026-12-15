# FSC coupon scrutiny — 2026-12-15

Scope: coupon branch settings UI → settings GET/PATCH → guarded RPC → bootstrap route/cache → purchase print handler → HTML → production canvas PDF. No unrelated module cleanup or Cloud writes.

The feature remains necessary: a shared branch flag is required for all operators. Reusing the existing system-manager authorization and bootstrap is smaller than adding a second startup request or a new customer document-status model.

## Experiment ledger

1. Cold trace: settings were only mapped in `useLocations`, while `LanFlowApp` initializes print locations from `/api/lanflow`. The bootstrap route maps every location but omitted `fscSettings`. Candidate causes ranked: bootstrap omission, stale offline cache, missing database values. A direct `locationFscSettings` control correctly reads the same enabled row; the bootstrap repro does not touch localStorage and supplies both database columns. This rules out cache and missing data for this failure.
2. Runnable regressions before edits: `tests/fsc-coupon.spec.ts`, tests named “online bootstrap…” and “coupon fields…”. Both fail deterministically. Bootstrap returns undefined for enabled and disabled locations. Browser overflow is 636px for a long reference in a 250px field, and 281px for the largest accepted coupon amount in a 250px field.
3. Differential controls: a short reference and 1,000kg do not overflow. Changing only reference length exposes `.rate`; changing only accepted weight exposes `.extra`. Candidate causes ranked: missing wrapping/fixed amount font size, QR stretching layout, PDF conversion. Overflow exists in browser HTML before PDF conversion; other fields remain 250px wide, ruling out the latter two causes for these failures.
4. Source trace: bootstrap mapping drops the flag before `setLocations`; print tests had called the renderer directly and therefore skipped this seam. Coupon rate had no wrapping for an unbroken token, and amount used fixed 30px with nowrap. Regression tests now traverse the real bootstrap handler and browser layout. The source-module VM and headless browser harness provide deterministic boundary observations; no production instrumentation was added.
5. Fix: map validated branch flags in the existing bootstrap response. Wrap long references and use 22px only for large amounts; regular sample amounts remain 30px. The normal bill and paid amounts remain unchanged.
6. Dead-code evidence: repository search found no generated `.basis` or `.note` elements after their text was removed. Deleted those CSS rules, removed the CSS constant's unused public export, and deleted the preview generator's obsolete campaign/QR/CSS copies. The generator now consumes the production renderer only.
7. Post-fix targeted regression: 49 tests passed, including the two previously failing cases and existing bootstrap/auth contracts. Both enabled/disabled branch flags now survive the real bootstrap route; reference and accepted-amount overflow is zero. Removed the obsolete one-off implementation generator so it cannot recreate the old footer.
8. User refinement during scan: removed reward/bank-document items 6–7, inserted handwritten recipient-name/phone lines before the restriction in each coupon, generated PDFs for all three products with the production canvas renderer, and visually inspected all rendered pages. The normal sample amounts retain their original size.

Reproduction logs: `output/fsc-coupon/scrutiny-repro.log` and `scrutiny-controls.log`. These logs precede the fixes. Final verification is recorded below after checks complete.

## Final result

- `npm run verify`: exit 0; 2,335 tests passed, 2 existing skips; lint, typecheck, build, source-size, import boundaries, service-worker and bundle checks passed. Initial first load remains 313.8/320 kB.
- `tsc --noEmit --noUnusedLocals --noUnusedParameters`: exit 0, no diagnostics.
- The longest accepted fractional amount (`999999999.99kg`) also passed the browser overflow regression independently after the full suite started.
- Latest production-rendered PDF previews for rubber, cassava and dried cassava were visually inspected after the recipient-field refinement. Existing 11-assertion database verification remains applicable: this review changed no SQL.
- Verdict: fixed and locally verified; deploy the existing migration before the web release. No Cloud deployment was performed.

## Second scan — fault paths and stale state

Intent remains a shared branch-controlled presentation footer. The existing bootstrap, permission checks and revisioned save remain sufficient; no new runtime layer is needed.

Trace covered `BranchFscCouponSettings` read/save/read-back without write replay → bounded settings Route → manager guard → guarded CAS RPC, then bootstrap/cache → selected location → conditional coupon import → PDF. All current FSC functions/imports have call sites. The previously removed CSS and duplicate preview generator have not returned.

Experiments: injected each RPC status (conflict, forbidden, missing branch, invalid input, unknown failure), thrown transport errors, malformed RPC receipts, missing/read-failing branches, invalid path IDs, oversized chunked input, and invalid UTF-8. Also injected out-of-order cache writes, mismatched cache revisions, corrupt JSON, and blocked/quota-failing localStorage. The existing regression cases cover bootstrap propagation, all three products, and PDF overflow.

Result: 52 targeted tests passed. No additional production bug reproduced and no additional dead code found. Only regression coverage and this ledger were extended in this scan. The previous full verification/build remains the latest production-build evidence because production code is unchanged.

Subsequent release: the user authorized main publication; Cloud migration was installed before the web push. See [release receipt](fsc-coupon-release-20261215.md). Earlier “no Cloud deployment” statements describe the scan boundary before that authorization.

## Hosting failure follow-up

Hosting lacked Chromium; two tests launched it from the isolated build suite. Ranked causes were: missing hosting browser dependency, runtime PDF failure, and branch authorization. With `PLAYWRIGHT_BROWSERS_PATH` set to an empty directory, exactly those two tests fail at launch before application code runs. Their control run with Chromium passes. Moved them intact to the CI UI smoke suite, which already installs Chromium; the entire verify gate is checked with an empty browser path. The UI button itself needs no runtime change.
