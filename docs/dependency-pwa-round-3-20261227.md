# Dependency/PWA round 3 — 2026-12-27

Baseline: `88c65c3d9af087ffa123c6e863f80802cccc87cc`. Scope: Daily tasks 16–23, including 21.1–21.3. Local verification is separate from hosted CI/deployment.

## Changes and call paths

- Keep Next.js `15.5.29` and next-pwa `10.2.9`. A scoped `next → postcss` override selects `8.5.35`; the separate development copy remains `8.5.26`. Updating only that development copy would leave Next's vulnerable `8.4.31` installed.
- Scope `serialize-javascript: 7.1.6` to `@rollup/plugin-terser`. Both `next-pwa → workbox-build@7.1.1` and `next-pwa → workbox-webpack-plugin@7.1.0 → workbox-build@7.1.0` resolve through the tested Rollup plugin. No Workbox major update or app/UI change is needed.
- `scripts/check-pwa-toolchain.mjs` follows both paths, checks CommonJS loading, invokes the real Terser worker with normal RegExp property mangling, verifies the source map and evaluates the resulting ordinary code. It runs in `npm run verify`.
- `scripts/check-service-worker.mjs` independently parses the complete generated precache array, compares every entry against `offline-assets.json`, checks `.next/BUILD_ID`, and verifies each decoded URL has a corresponding local artifact. The writer's regex cannot silently omit entries while this check passes.
- CI now rejects both high and critical audit findings. Moderate findings remain visible.
- `PW_PROJECT=pwa PW_PWA_PREBUILT=1` validates and serves an existing production build rather than rebuilding it. Default PWA commands still build. All test/browser/server environment values must target the same disposable local Supabase project used to build the client.
- `npm run test:pwa-upgrade` requires `PWA_BASELINE_DIR`, an independently built baseline with its own `.next`, `public`, and dependencies. The test is excluded from ordinary Chromium discovery; it has a separate config and no automatic rebuild.
- `tests/pwa-account-partition.spec.ts` creates real rubber and income drafts through the UI. A positive control proves both reach the held transport under A; after logout/login B, neither is displayed/submitted, and both remain unchanged after B's offline reload. Compare against the snapshot after A's normal online preparation, before logout.

## Audit

| Audit | Before | After |
| --- | --- | --- |
| Full | 17: 2 high, 15 moderate | 11: 0 high/critical, 11 moderate |
| Omit dev | 10: 2 high, 8 moderate | 4: 0 high/critical, 4 moderate |

Verify current audit JSON for exact advisory IDs rather than treating these counts as permanent. The fixed packages disappear from both reports. Remaining production findings are `fast-uri`, `semver`, `terser` and the dependent next-pwa meta finding; the full report also includes ESLint/minimatch/selector-parser paths. These are predominantly tooling dependencies, but an audit's production classification does not itself establish browser/server reachability. They remain follow-up work, outside the two high findings targeted here.

The removed direct advisories are PostCSS `GHSA-qx2v-qp2m-jg93`, `GHSA-6g55-p6wh-862q`, `GHSA-fxqj-rqcc-2cmp`, `GHSA-r28c-9q8g-f849` at `node_modules/next/node_modules/postcss`, and serialize-javascript `GHSA-5c6j-r48x-rmvq`, `GHSA-qj8w-gfj5-8c6v`, `GHSA-m5mm-p8h7-m29v` at `node_modules/serialize-javascript`. The corresponding Next/Rollup/Workbox meta findings also disappear. Every installed PostCSS/serializer copy was checked, not only package names at the root.

Sources checked: [PostCSS incomplete fix, patched in 8.5.23](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp), [serialize-javascript later advisory, patched in 7.1.3](https://github.com/advisories/GHSA-m5mm-p8h7-m29v), [npm parent-scoped overrides](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#overrides). Versions chosen cover the later advisories as well as the original high findings.

## Reproduction and experiment ledger

| Experiment | Observation and consequence |
| --- | --- |
| Baseline audit and resolution | Next's nested PostCSS 8.4.31 and Rollup's serializer 6.0.2 reproduce the two high findings. Preserve original lockfile/build A before installing replacements. |
| Existing queue test stack | API57461's old project had schema changes absent from migration history; migration application failed because a function already existed. Preserve its containers/data stopped and use a fresh disposable `lanflow-dependency-test`, migrated through `20261225030000`, on the guarded local API port. No ordinary local/Cloud reset. |
| Clean install with scoped overrides | Both real Workbox paths pass CJS/worker/RegExp/source-map checks on Node22.24.0. The framework remains on the same major. Transitive nanoid update is required by the newer PostCSS; obsolete randombytes/safe-buffer copies disappear with the serializer update. |
| Full manifest checker | Initial filesystem check failed on percent-encoded `[locationId]` route chunks. Decode URL paths before local lookup. A and B then pass all 199 assets. Negative controls reject both a removed asset and a stale buildId; restore baseline bytes afterward. |
| Existing PWA tests | Logout used a text selector for a hidden compact-menu button; income/expense used a broad selector that opened approval settings instead of the module tab. Use the real account menu, exact role names and the visible authenticated navigation. Preserve all logout, queue and persistence assertions. |
| Rubber offline reload test | The UI now calls Web Share after saving, whereas this old test expected downloads and an old modal title. Headless Chromium displayed the existing unsupported-share retry dialog, blocking the next create. Reuse the established native-share test strategy: emulate only navigator capabilities and capture the actual File/PDF bytes; use the current `บิลปกติ` dialog. The isolated rubber rerun passes without modifying application code. |
| Account partition fixture | Incomplete manually injected create payloads were unsuitable for rendering real modules. Replace them with real UI-created drafts. Warm the branch approval policy and income numbering online before creating offline; asset readiness alone does not warm the branch's business policy. A positive control rules out a passing test caused by unsendable fixtures. |
| Account snapshot timing | A legitimately removes `localContextPending` while preparing its command online. Freeze the comparison after that preparation and before logout; B must preserve the entire prepared payload, IDs, owner, location and status. |
| Worker lifecycle | A new controller may initially be `activating`. Await `activated` rather than assuming `controllerchange` completes activation synchronously. Hold command-context GET and both direct/central mutation POST paths until the version/queue checks finish. |

## Verification and artifact switching

Local evidence is under ignored `output/round3-1227/` and `output/pwa-upgrade/`. Credentials and persistent browser state remain ignored and are not documentation artifacts.

The upgrade integration runs an actual Next production server for A, B and rollback A on `http://127.0.0.1:3001`. It retains one persistent browser profile. Every switch verifies the served buildId and worker SHA-256, awaits a real controller change/new activated worker and checks target precache entries. Real bills are entered through the UI offline. A browser-only fetch hold delays command preparation and submission while the new worker and app load; no queue/cache deletion forces a pass. The test compares queue ID, command ID, payload, owner and location before releasing sync, then verifies a single database row and an empty matching outbox. Rollback uses a new pending bill, not the already synced upgrade bill.

To reproduce, use Node22 and export the disposable local URL, publishable key, service key and queue database URL as process environment for both builds, both servers and Playwright. The local API must pass `tests/support/integration-target.ts`; ordinary local/Cloud data must not be reset for this exercise. Prepare the schema and synthetic auth fixtures first. Keep port3001 free and avoid building into a directory while a server is using it.

```powershell
git worktree add --detach <baseline-directory> 88c65c3d9af087ffa123c6e863f80802cccc87cc
# In the baseline directory, with the same synthetic local environment:
npm ci
npm run build
# Back in the candidate checkout:
npm ci
npm run verify
$env:PW_PROJECT = 'pwa'
$env:PW_PWA_PREBUILT = '1'
npx playwright test tests/rubber-bills-pwa.spec.ts tests/income-expense-pwa.spec.ts tests/auth-cache-offline.spec.ts tests/pwa-connectivity-matrix.spec.ts tests/lao-receipt-pwa.spec.ts --project=chromium-pwa
npx playwright test tests/pwa-account-partition.spec.ts --project=chromium-pwa
$env:PWA_BASELINE_DIR = '<absolute-baseline-directory>'
npm run test:pwa-upgrade
```

Do not copy browser profiles, local keys or logs containing credentials into source control. Retain the original A/B artifacts for rollback investigation. The normal PWA command still builds unless `PW_PWA_PREBUILT=1` is explicitly set.

## Verified results

| Check | Result |
| --- | --- |
| Node22 clean install and full `npm run verify` | Exit0; lint/typecheck/source/import boundaries, auth outage, actual worker smoke, 2,946 isolated pass / 2 skip, build, SW, full manifest and budgets pass |
| UI smoke | 428 pass in one run |
| Existing PWA regression and offline Lao PDFs | 16 pass in one run, including setup |
| Additional account partition browser | 2 pass including setup; two real drafts, positive send control under A, no cross-owner send under B, offline reload retains both |
| Upgrade/rollback | 2 pass including setup; 21.1–21.3 complete in 40.1s, same persistent profile/origin, one database row and zero matching queue entries for each of two distinct bills |
| Manifest negative controls | Missing asset and stale buildId rejected; restored A passes |
| Audit high gate | Exit0; full 11 moderate, omit-dev 4 moderate, no high/critical |
| Final added-test checks | Typecheck, ESLint zero warnings, source-size ratchet and diff whitespace check pass |

First-load JS is **318.2/323.0 kB**. Time/payroll chunk is **101.0 kB raw / 27.5 kB gzip**, within both budgets. Both manifests contain all **199 assets**. A was built with Node24.19.0 and is served/tested by Node22.24.0; B was clean-installed, built and tested with Node22.24.0. Existing PWA regression used the first verified B build; the final build from the same app source, lockfile and configuration was then used for account partition and upgrade/rollback. These are separate recorded runs, not one combined browser run.

| Artifact | BuildId | Served worker SHA-256 |
| --- | --- | --- |
| A and rollback A | `iBZpAqmqFEYAEzU19Cw8M` | `480d0bcd509d56c2003d25e4e7506c827f928642786fb1510a66b3c534556558` |
| Final B | `KgNQHI9Or7DDjPoVjbQwE` | `6e5417544590c7de03ad3b385028d75a5ac9b23e2b61a0aa1c26a35e6d7d831a` |

Evidence files: `verify-final.log`, `ui-smoke.log`, `pwa-final.log`, `account-final.log`, `upgrade2.log`, `audit-{before,after}.json`, `audit-prod-{before,after}.json` in `output/round3-1227/`; version and synthetic queue evidence in `output/pwa-upgrade/evidence.json`. Test artifacts are bound to the disposable API57461 environment and are not deployment artifacts.

After verification, the disposable `lanflow-dependency-test` stack is stopped with its data retained, and the previously running `lanflow-queue-1217-local` containers are restored. Before repeating browser tests, start the intended disposable stack on the guarded port with its matching environment; do not assume the process currently serving API57461 is the correct fixture. No ordinary local or Cloud database was reset.

## Final review and limits

The smaller configuration-only fix closes the target findings, so a framework major upgrade is unnecessary. Traced paths include Next's actual CSS parser; both Workbox/Terser workers; generated SW/manifest and middleware exclusions; browser controller/precache transitions; IndexedDB command identity/owner/location; and the authenticated API's final database row. UI, PDF and queue assertions were retained while repairing outdated fixtures/selectors. No application, auth-policy, API or schema source changed.

No unresolved blocker was found in that surface after the documented fixes/reruns. Remaining warnings are four distinct deprecated dependencies (`inflight`, `glob`, `sourcemap-codec`, `source-map`); build/cache diagnostics and `NO_COLOR`/`FORCE_COLOR` test-environment notices were also observed. A fresh baseline build reports the existing Supabase Edge `process.version` warning. None is evidence that the remaining moderate advisories are fixed.

Verdict from local review: **ship the reviewed source**; the largest release condition is hosted validation of that exact source revision. At the close of local verification, round3 was uncommitted/unpushed with no new hosted CI/Vercel result or Cloud migration. The user subsequently requested commit/push/deploy. Publication must verify exact-SHA CI and deployment plus hosted login/permissions/PDF/offline smoke; record the observed publication result separately from this local evidence. Previous hosted CI results belong to rounds1–2.
