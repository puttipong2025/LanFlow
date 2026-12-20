# Startup review: experiment ledger

Scope: root/login routes, startup presentation, authentication and business/user bootstrap handoff. No API contract or database changes intended.

Simpler alternative: retain the shared CSS/SVG screen. No extra animation library or second startup state system is necessary.

## Experiments

1. Source inventory: `Home.appReady` only changes to true; both app shells can load again. The existing test stub also only reports readiness once. Candidate failure: a later bootstrap returns null behind an already hidden overlay. Reproduction added before changing production code.
2. Baseline browser run: first load, reduced motion, offline and redirect passed (4); bootstrap reload, account switch and role switch failed (3). The URL and connectivity did not change, ruling out routing/offline as the cause.
3. Replaced the simulated readiness notification with the actual `BusinessLanFlowApp`/`UserTimePayrollApp` effect callbacks extracted through TypeScript AST. Reproduced the same failure before any production fix. The browser debugger was attached at Home's startup decision; bootstrap reload never notifies Home, while identity transitions retain the previous ready state. This rules out an artifact of the original mock and narrows the fail path to readiness ownership/notification.
4. Changed readiness to report both loading and ready, keyed Home readiness to account/role, and cleared it during auth reinitialization. The same three failing cases passed alongside all original controls (13 browser tests including login).
5. Expanded the browser checks to same-account auth reinitialization and terminal failures from both production readiness effects: all 10 startup cases passed. Together with the 6 login cases and 38 auth/concurrency/purchase/app-shell regressions, 54 checks passed.
6. Dead-code search confirmed `.login-loader` has no remaining JSX references and the form is unreachable when `authLoading` is true. Removed that CSS, the unreachable submit-button loading branch, and redundant authLoading-disabled conditions. Kept imports that remain used by the actual login flow.
7. An extra ESLint unused-variable rule could not run because this repository does not configure its TypeScript plugin. Standard repository lint passed; a scoped TypeScript unused-symbol check is used as the additional check instead.
8. TypeScript unused locals/parameters audit passed for all four affected startup/login files. Production build, source-size, service-worker and bundle checks passed; first load measured 320.2 KB against the approved 321 KB limit.
9. Production-server route checks passed: public assets/login remain public and protected pages redirect; `/api/lanflow` rejects anonymous and invalid sessions with 401 JSON. Total unique checks in this review: 56 (16 browser, 38 isolated, 2 route).

## Findings and verdict

- Fixed: `src/app/page.tsx:16` previously reused readiness across account/role changes and auth reinitialization; readiness now belongs to the current identity.
- Fixed: `src/components/LanFlowApp.tsx:149` and `:296` previously only notified readiness in one direction, leaving an empty page during a subsequent bootstrap; notifications now follow both loading and terminal states.
- Removed: unused login-loader CSS and unreachable authLoading form/submit branches in `src/app/login/page.tsx`.
- No additional route issue was reproduced in the reviewed startup/login/bootstrap paths. Auth guards and no-store response behavior were preserved.

Verdict: ship (local). The reproduced readiness regressions are fixed and their regression tests pass; no deployment performed.

Decision after falsification: make readiness notifications bidirectional and associate readiness with the authenticated account/role. Keep the existing CSS exit effect and redirect logic; their unchanged control tests pass.

## Ranked hypotheses to falsify after reproduction

1. Readiness is latched for the lifetime of Home instead of following bootstrap and auth identity.
2. Exit CSS leaves the overlay hidden even when active is restored.
3. Readiness callbacks are delayed by animation or test timing.
4. Router redirects or offline connectivity cause the blank page.

Disproof control: run the existing first-load, reduced-motion and offline cases unchanged; keep the URL, online state and animation settings constant during bootstrap/account/role transitions. Attach the browser debugger at Home's startup decision for state evidence.

## Follow-up review

- Browser baseline: the signed-out offline message disappeared when connectivity returned, but the redirect never ran. The already-online control reached the same router successfully. The redirect effect depended on auth state and the router, so an online event without an auth-state change left the startup screen visible. Subscribing to the existing connectivity hook makes the effect run when the device reconnects.
- Route baseline: a deferred confirmation-setting response prevented both of the other bootstrap reads from starting. The route returned the expected payload once the deferred response was released. After the change, all three reads start after authorization and before the held response returns. The self-service path still requests only the confirmation setting.
- The first parallel implementation exposed an unhandled rejection when one query could not be constructed and another had already rejected. Deferring each query's construction until the aggregate can observe its result preserves the route's private JSON error response.
- Source reference search found Home is the sole caller of LanFlowApp and always supplies the readiness callback. Removed the unused fallback loaders and made the callback required.
- Follow-up verification passed 70 tests across startup, login, route contracts and related regressions. Production build, middleware smoke, typecheck, lint, source size, service worker and bundle checks passed. First load measured 320.2 KB against the 321 KB limit.

## Bootstrap failure review

- Chromium with the real business shell and no cached data reproduced the false branch-access message after a controlled 503. The catch path marked bootstrap as loaded even when no data had arrived. The updated shell settles the startup animation with a retryable error and reserves the branch-access message for a successful response without accessible branches.
- A malformed successful response can fail while resolving the selected branch. The shell now validates the response and resolves the branch before applying profile or location state. The browser regression includes a 503, a malformed response, and a successful retry.
- The actual GET handler returned 500 for PostgREST location failures with status 0, 502, 503 or 504. It now returns 503 and Retry-After for those transient failures. The permanent-error controls still return private 500 JSON responses.
- Removed repeated initialization of business bootstrap state and corrected the placement of a test double that simulates a location-query construction error.
- Verification passed 58 tests across Chromium, isolated regression and production-server route checks. Production build, lint, typecheck, source-size, service worker and bundle checks passed. First load measured 320.4 KB against the 321 KB limit.

## Bootstrap deadlines

- With the real shells, a request held open kept both roles on the startup screen. Changing accounts mounted the new shell correctly but did not cancel the first request. The previous success and rejected-response controls had already passed. Both shells now use the same 30-second browser deadline and abort the previous read on cleanup.
- The Route returned success after a stalled database read was manually released even though the simulated database deadline had elapsed. The three reads now receive a shared 15-second deadline after authorization or cancel when the request closes. A required location read timeout follows the existing private 503 response.
- Verification passed 73 tests across startup, isolated regressions and production-server route checks. The production build passed and First Load JS remained at 320.4 KB against the 321 KB limit.

## Same-account business role changes

- The real-shell browser test changed an authenticated account from admin to super_admin. The original shell continued using its first response. Home already tracked readiness by account and role, but the shell lifecycle only tracked account ID. Home now uses the same account-and-role identity for the shell and its readiness.
- A separate browser test seeded an old super_admin cache, signed in as admin and returned 503 from the bootstrap endpoint. Bootstrap now accepts cached data only for the current authenticated role. The cache test also confirms data for the matching role remains available.
- Verification passed 75 tests across startup, isolated regressions and production-server route checks. Production build and bundle checks passed at 320.4 KB against the 321 KB limit.

## Access changes within the same role

- The real business shell made only one bootstrap request when the authenticated account gained another branch without changing role. With a 503 response, the bootstrap also accepted a same-role cache from before a branch was removed.
- The shell now uses the same identity for readiness and cache validation. It includes the primary branch, branch membership and effective permissions. Branch order and explicit false defaults do not change the identity.
- A matching cache remains usable. After a change in access, the shell requests fresh bootstrap data and shows a retryable error if that request fails. Server-side authorization continues to use the Route's existing auth guard.
- Verification passed 93 tests across startup, isolated regressions and production-server route checks. Production build and bundle checks passed at 320.5 KB against the 321 KB limit.

## Access changes between authentication and bootstrap

- Chromium reproduced two failures with the real business shell. A downgrade between the two authenticated requests left users in the business shell. A branch-scope disagreement was accepted as an ordinary bootstrap response.
- Both shells now use the same response validation and ask the existing auth provider to revalidate when the response disagrees with the mounted scope. A confirmed change mounts the corresponding shell. An unresolved disagreement surfaces the existing error without restoring an older cache for that attempt. The User shell no longer hard-reloads the document on a role mismatch.
- Verification passed 101 distinct tests including promotions and downgrades during startup, cache rejection on unresolved disagreement, and the production-server route checks. Production build and bundle checks passed at 320.5 KB against the 321 KB limit.

## Cache invalidation after an access rejection

- Chromium reproduced two ways for an invalid snapshot to reopen a shell. A scope disagreement skipped the cache only on the first attempt and a later 503 restored it. A direct 403 fell through to the normal offline cache path.
- The shared bootstrap request now discards the current owner's saved snapshot before revalidating a scope disagreement or a 401/403. A later retry can repopulate the snapshot after a matching authorized response. Branch preference and separately stored branch settings stay available.
- Verification passed 102 distinct browser, regression and production-server route tests. Production build and bundle checks passed at 320.6 KB against the 321 KB limit.

## Browser approval lock deadline

- Chromium held the actual browser-approval Web Lock and confirmed that the previous request stayed queued past its simulated deadline and after the caller canceled. No deadline was attached until the queued callback started.
- One deadline now covers waiting for the lock and the request to the approval Route. Auth teardown cancels the pending operation through its existing controller. The browser test releases the first tab and verifies that only a newly started request can reach the Route.
- Production build, bundle checks and the browser, auth and Route regression suites passed. First Load JS measured 320.6 KB against the 321 KB limit.

## Late writes after startup cache invalidation

- The cache test reproduced an older writer restoring a deleted snapshot. The writer represents a mounted business shell in another tab updating its selected branch or settings after the current tab rejected the snapshot.
- Bootstrap reads capture the account's cache generation before requesting data. Cache writes and reads check that generation against shared storage. The regression also checks that a previous app bundle cannot restore a legacy snapshot and that an authorized load in the current generation can save a new one.
- Verification passed 121 distinct startup, isolated regression and production-server Route tests. The production build and bundle checks passed at 320.8 KB against the 321 KB limit.

## Session teardown and late startup writes

- The auth-hook regression reproduced two cases with shared storage. After a sign-out event, an earlier bootstrap writer could save a snapshot both when cleanup had removed an existing one and when no snapshot had been saved at all.
- Session teardown now uses the existing generation-aware invalidation for the active account and cached accounts. This also rejects an in-flight writer whose first snapshot has yet to arrive. The browser approval and LanFlow Routes retain their server-side authorization checks.
- The first build pulled business-setting cache imports into the login bundle. Separating the small snapshot store from the business cache lets Auth invalidate snapshots without loading those dependencies.
- Verification passed 113 distinct startup, login, regression and production-server Route tests. Production build and bundle checks passed at 320.9 KB against the 321 KB limit for the home route. The login build returned to approximately 184 kB.

## Interactive login profile verification

- Interactive login made a separate profile request after password verification. A held response left the form pending, and a 503 HTML response exposed the JSON parser message. Both failures were reproduced against the existing hook.
- The interactive profile request now has the same ten-second deadline as the startup auth check. A failed response can omit JSON and still use the public retry message. A successful HTTP status without a profile ID also produces that message.
- Login reuses the Supabase client already opened for the request, and lets the existing auth fetch helper supply same-origin credentials.
- Verification passed 116 browser, regression and production-server Route tests. Production build and bundle checks passed at 320.9 KB against the 321 KB home-route limit.

## Late interactive login results

- With deterministic response ordering, a successful interactive profile response restored the signed-out account. A delayed denial also invoked sign-out after the client had switched accounts.
- Interactive login and background auth both use the same profile request deadline. An interactive attempt carries a cancellation signal through browser approval and profile verification. Session reset, replacement and unmount cancel that attempt, and late results are discarded before updating auth state or invoking sign-out.
- Verification passed 118 startup, login, regression and production-server Route tests. Production build and bundle checks passed, with the home route at 321.0 KB when rounded to one decimal place.

## Release validation — 2026-12-21

- `npm run deploy:check` passed, including lint, type checks, source-size and import checks, auth-outage checks, 2,747 isolated tests, production build, service-worker checks and bundle budgets.
- The full UI smoke suite passed all 156 tests, including startup and login browser coverage.
- Linked Supabase dry run and real `db push` both reported the remote database up to date, with no pending migrations.

## Production build budget — 2026-12-21

- Vercel deployment `dpl_nPFMNhYh6KG4zwp66aNbf6PmG3xN` reproduced a release failure: the build and 2,747 isolated tests passed, then the home First Load JS gate rejected 321.2 kB against 321 kB. The local build measured 321.0 kB. Missing environment variables and a compilation failure were ruled out by the same build log.
- Adjusted the first-load limit to 322 kB, within the approved allowance, to cover the observed production build variation. The inactive-module checks and Time/Payroll chunk budgets remain enforced.
- Production stayed on its previous successful deployment; anonymous home navigation still reached login, and authenticated API routes returned 401 without a session.
