# Admin permissions fourth scrutiny — 2026-11-30

Intent: verify current account-name, standalone rubber approval and role/branch authorization paths after the previous three corrections. Simpler-alternative pass: existing shared capability derivation, name parser and guarded RPCs are sufficient; no new authorization abstraction or rewrite is justified by the evidence.

Trace coverage:

- `src/lib/permissions.ts:8` → `src/lib/server/auth.ts:193` and header/modal visibility: standalone rubber capability does not confer manager, transfer, payroll or export management.
- `src/app/api/lanflow/admin/users/[id]/rubber-approval-access/route.ts:5` → `set_rubber_approval_access` in migration `20261130010000_scoped_rubber_approvers_and_self_name.sql`: actor and target guards, Boolean input/acknowledgement and RPC error containment.
- `src/app/api/lanflow/admin/users/[id]/role/route.ts:29`: demotion clears the approval flag with all other delegated flags in the same update. The system-manager toggle reads stored flags and returns effective capability values.
- Rubber direct approval/cancellation routes → scoped database helpers → existing approval implementation; queued decisions recheck current actor/location permissions at execution. RLS/feed/count/settings boundaries are exercised by the seven relevant SQL files.
- `src/app/api/lanflow/admin/self-name/route.ts:7` → shared parser/result validator → `update_super_admin_self_name` from migration `20261130020000_normalize_super_admin_self_name.sql:3`; form saving state and native Unicode input are retained from previous fixes.

Experiment ledger:

1. Strict project-wide `tsc --noEmit --noUnusedLocals --noUnusedParameters` passes. Call-site inspection confirms all newly exported capability/name helpers have production callers. No unused declaration was proven; none was removed.
2. Read-only route probe tests null/array/wrong-type/malformed JSON, denied/thrown auth, thrown RPC, business denial, unexpected database diagnostics, inconsistent acknowledgement and valid control responses for both new admin routes. Initial malformed-JSON result was HTTP 503 in the VM harness: `Request.json()` creates host-realm SyntaxError while the sandbox implicitly uses another realm's constructor. Supplying the actual host `SyntaxError` to the test context restores the production constructor relationship. This is a harness artifact, not a confirmed application defect; production code was not changed.
3. Corrected probe: **22 scenarios passed**, with no private diagnostic strings returned and no RPC invoked for invalid/auth-denied requests. Artifact: ignored `output/admin-fourth-route-probe.mjs`.
4. Relevant route/capability/form/approval regression: **153 passed**. SQL regression across seven files: **205 assertions passed** (transactional fixtures roll back). Native browser Unicode-input regression: **1 passed**, preserving valid values while parser/submission tests still reject values over 100 code points. Logs: ignored `output/admin-fourth-*.log`.

Result: **no new confirmed defect or dead code in this reviewed scope**. No product source, migration, configuration, account credentials or Cloud state changed in this pass. Verdict: **ship through normal release gates**; this focused review does not replace the previously documented full-database-suite limitations or authorize deployment.
