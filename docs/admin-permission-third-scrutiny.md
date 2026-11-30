# Admin permissions third scrutiny — 2026-11-30

Intent: verify role demotion, standalone grant/revocation, repeated calls, error containment and name-input contract after the previous fixes. Simpler-alternative pass: reuse existing capability derivation, current atomic role update and name parser; no new authorization layer is justified.

Ledger:

1. Strict project-wide TypeScript unused-local/parameter scan passes. Trace confirms role demotion clears the new capability in the same database write and the system-manager toggle returns effective standalone capabilities from stored flags. Grant RPC checks current actor privilege and limits targets to active ordinary Admins.
2. Native-browser name-entry repro renders the actual `SuperAdminNameForm` to Chromium and enters text via `keyboard.insertText`. ASCII 100-character control is preserved, while a valid 51-code-point astral Unicode name is silently truncated to 50. The actual shared parser accepts both inputs.

Ranked hypotheses to falsify: (1) HTML `maxLength=100` counts UTF-16 units while the application/database enforce 100 Unicode code points; (2) clipboard/text entry itself truncates; (3) parser rejects astral characters; (4) an API/database limit causes the loss. The repro has no API request, uses actual production markup and an ASCII control; parser checks disprove hypotheses 3 and 4. Attach CDP Debugger and inspect the live input limit before further controls. This native browser enforcement has no JavaScript failure frame to step into. Repro artifact: ignored `output/admin-third-name-length.mjs`; regression: `account name input preserves valid Unicode through browser text entry` in `tests/admin-rubber-approval-browser.spec.ts`.

3. CDP Debugger attaches and `Runtime.evaluate` confirms the actual DOM input limit is 100. The committed browser regression fails on 51 Unicode characters before any API or database call. Minimal fix: native input admits at most 200 UTF-16 units; `parseProfileName` remains the unchanged authoritative 100-code-point validator, so ASCII/astral names beyond the business limit are still rejected by the form/route. No database change is needed.

4. Native-browser regression now passes for 100 ASCII, 51 astral and 100 astral characters. Actual form-submission tests independently confirm 100-code-point values are sent/saved while 101-code-point ASCII and astral values send no request. This disproves a clipboard limitation and verifies the wider native allowance does not widen the business rule.
5. Final regression: **153 route/capability/form/approval tests passed**, **205 SQL assertions passed across seven files**, **one native-browser test passed**. ESLint, full strict unused TypeScript scan and `git diff --check` pass. Only the input limit changes production code in this pass; no new schema migration, account fixture or deployment is involved.

Finding **[P2] valid Unicode names were silently truncated by the browser**: `src/components/admin/SuperAdminNameForm.tsx:33` capped input at 100 UTF-16 units, while `src/lib/admin-profile-name.ts:7` and PostgreSQL `char_length` accept up to 100 Unicode code points. Native text entry with 51 astral characters loses the last character even though the name is valid. Fixed the native cap to 200 units and retained the shared 100-code-point validation.

Dead code: no unused declaration was found or deleted in this pass. Verdict: **ship after normal release checks**; the proven input truncation defect is fixed with native-browser and submission coverage. No additional authorization defect was confirmed in the traced grant/revocation/demotion routes and queue regression.
