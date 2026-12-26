# Dependency and CI maintenance rounds 1 and 2

The user authorized rounds 1 and 2 of the Daily 2026-12-26 plan. Round 3 covers Next.js/PostCSS and Workbox/PWA and remains pending. The baseline is commit `87a4a3dfa48f3dfb9ba8520910008e2b1866f9c1`.

## Changes

- Update only five existing lockfile entries within their parents' accepted ranges. Cross-spawn changes from 7.0.6 to 7.1.2. Brace-expansion changes from 1.1.18/2.1.4/5.0.9 to 1.1.22/2.1.8/5.1.6. Source-map-js changes from 1.2.1 to 1.3.0. Package manifest, Next.js and Workbox versions retain their existing values.
- Use checkout/setup-node v6 and Supabase setup-cli v2 in Quality gates. The application Node version remains 22 and the Supabase CLI remains 2.118.0. The action runtime is separate from the application runtime.
- Run `npm audit --audit-level=critical` after installation in web-gate, including development dependencies. A registry failure also fails this step and must be diagnosed from its output.
- Rename the local mail section to `[local_smtp]`. The pinned CLI generates this name in new configurations. Its service exclusion still accepts `inbucket`, so the existing preparation command retains that service name. The ordinary mailbox port remains 55424.
- Wrap the shared individual-bonus SQL fixture in a transaction. Its extracted SQL includes `SET CONSTRAINTS`, so both concurrency and browser callers now commit the complete fixture before other sessions read it.
- Bring individual-bonus browser selectors into line with the existing product-specific settings. Select the rubber section explicitly, use the current age-field labels, and close the REX detail dialog before returning through navigation. Existing business-result assertions and leave-confirmation checks remain in place.

## Audit and installation evidence

Audit changes from 20 findings (critical 1, high 4, moderate 15) to 17 (critical 0, high 2, moderate 15). Remaining high findings are PostCSS and serialize-javascript, assigned to round 3. Full and omit-development reports are stored separately.

The actual critical gate fails with exit 1 against the baseline lockfile and passes with exit 0 against the updated tree. Installation succeeds with 668 packages both in the workspace and a separate copy whose Windows path contains spaces and Thai characters. Windows lint, TypeScript checks and `eslint --env-info` pass. Local Node is 24.19.0 with npm 11.17.0, while the workflow specifies Node 22.

## Debug ledger

| Experiment | Result |
| --- | --- |
| Original individual-bonus concurrency fixture | Four tests pass but emit SET CONSTRAINTS outside transaction |
| Same PostgreSQL command inside BEGIN/ROLLBACK | No transaction warning |
| Fixture wrapped in BEGIN/COMMIT | Four concurrency tests pass and the transaction warning disappears |
| Browser fixture with legacy selectors | Settings lookup waits for an obsolete branch heading and age labels |
| Current product-specific settings selectors | Bonus creation, response-loss recovery and mobile checks pass |
| Return from REX source without closing detail dialog | Navigation remains covered by the native modal |
| Close the source dialog before returning | Preserves the intended user navigation sequence |
| Broader DB tests against old Local schemas | Missing branch/kip fields and retention groups; use migrated disposable stacks |
| pgTAP and concurrency together on one database | A race-test trigger interferes with bulk fixtures; run these suites sequentially |

## Review and verification

The smaller solution is a transitive lockfile update, one local-config rename and targeted fixture/test corrections. No application UI, API, Auth policy, production database or migration definition changes are included.

Actionlint validates the workflow. Upstream action metadata confirms Node 24 for checkout/setup-node v6 and a composite action for setup-cli v2. Actual hosted action execution requires a CI run after push.

The full `npm run verify` passes with 2,946 isolated tests and two existing skips, production build, service-worker checks and bundle checks. Initial JS is 318.1 kB within the 323 kB budget. UI smoke passes 428 tests. Branch settings UI against the migrated dedicated stack passes 12 tests. Targeted bonus and stock pgTAP passes 108 assertions across two files, retaining expected invalid-UUID diagnostics.

Final integration results are recorded in the Daily checklist and the ignored evidence directory `output/rounds-1226-local/`. Aborted attempts and runs against stale schemas are diagnostic evidence and must not be reported as passing gates.

Individual-bonus browser tests pass all 17 cases against the real dedicated database. The isolated copy uses the final tracked fixture and test source with screenshot/trace capture disabled. Both source-return tests explicitly close the REX modal. Routes pass 122 tests. Final lint, typecheck and source-size checks pass, including additional lint/typecheck checks with Node 22.

Database coverage required environment corrections and targeted reruns. The migrated concurrency run passed 74 cases with 12 skips and four failures. Two purchase-history cases then passed on the freshly reset disposable REX stack. The two scheduled-worker cases passed on the allowed queue stack with `LANFLOW_RUBBER_TEST_CONTAINER` explicitly set. This covers all 78 applicable cases across runs, with 12 existing skips. It is not a single uninterrupted green database-gate run.

The full pgTAP run covered 146 files and 4,326 assertions. It failed two batch-count assertions in history_retention_background_test because the reused stack contained other expired history. All 35 assertions in that file passed when rerun against the fresh disposable stack. The other 145 files passed in the full run. Keep the original failure and successful rerun together when reviewing acceptance evidence.

The final audit remains 17 findings with no critical findings. Hosted Actions behavior and disappearance of hosted annotations remain unverified until a push triggers the new workflow. Local review finds no remaining blocker in the changed lockfile, config, workflow syntax or bonus fixture/test paths.

## Release and recovery

These changes are local until committed and pushed. Hosted Actions annotations and deployment status must be checked against the resulting commit. The scope has no schema migration to push.

Revert each affected file or lockfile package group independently when diagnosing a regression. Reinstall the matching manifest/lockfile pair and rerun the relevant checks. Reverting a security update restores its recorded findings. Preserve browser queues and business data throughout recovery.

## References

- [Checkout v6 metadata](https://raw.githubusercontent.com/actions/checkout/v6/action.yml)
- [Setup Node v6 metadata](https://raw.githubusercontent.com/actions/setup-node/v6/action.yml)
- [Supabase setup-cli v2 metadata](https://raw.githubusercontent.com/supabase/setup-cli/v2/action.yml)
- [npm audit exit behavior](https://docs.npmjs.com/cli/v11/commands/npm-audit/)
