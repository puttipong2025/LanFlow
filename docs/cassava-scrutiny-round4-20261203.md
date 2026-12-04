# Business logic / route scrutiny, round 4 — 2026-12-03

Intent: review remaining shared queue completion, deletion recovery, notification/threshold and receipt eligibility seams, while rechecking the previous fixes and references.

Simpler alternative: keep shared helpers and existing routes. Do not add guards or refactors unless a reproducible failure establishes the need. A clean review does not require inventing changes.

## Experiment ledger

| Run | Trace / check | Result / implication |
| --- | --- | --- |
| 1 | Command acknowledgement → exact event comparison → one IndexedDB transaction containing queue deletion and receipt tombstone; manager deletion binds command/request/bill identity. | Atomic completion protects against receipt resurrection and concurrent replacement. Existing tests must verify these paths. |
| 2 | Probe deletion → command-context route; validate result → immutable replay → per-command single flight. | Product headers retained; uncertain or mismatched outcomes do not become confirmed results. |
| 3 | Weight/cash/count threshold route → existing parser → shared checker; inspect group writes and timer/storage scope. | Cassava is an explicit candidate kind in the shared parser. Apparent legacy weight helpers have real callers, not dead code. |
| 4 | Expanded AST identifier/reference inventory: 67 modules / 240 runtime exports, no single-identifier candidates. Strict unused locals/parameters TypeScript scan passes. | No additional demonstrably unused function, variable or import found in the scanned scope; no deletion justified. |
| 5 | Source-isolated queue/completion/background/receipt/context/recovery/product regressions: 227 pass. | Exact command identity, atomic tombstones, replacement protection, malformed receipts, prior cross-product fixes and Unicode boundaries remain green. Browser-only threshold test was excluded by the isolated configuration and is not claimed as coverage. |
| 6 | Isolated threshold parser, threshold-route failure and live approval-loader guards: 20 pass. ESLint and diff whitespace checks pass. | Total 247 scoped tests pass. No reproducible additional business/route defect established; production code and application databases remain unchanged. |

## Review result

Dead code: no additional proven unused declarations/imports in this scoped scan. Existing legacy-looking alert helpers have real runtime callers and were retained.

Bugs: no new reproducible finding. Traced `complete-command.ts`, `sync-request.ts`, `sync-result.ts`, the threshold group/check handlers and their consumers; tested partial failure, exact acknowledgement, concurrent replacement, private error responses, invalid feed identities and previous regression boundaries. This is scoped review evidence, not proof that every repository path is defect-free.

Verdict: pass for the reviewed Local workflow; existing correctness guards hold under the 247 executed cases. No speculative code changes, new migration, Cloud write, commit, push or deployment. No new durable decision/contract was introduced, so routine verification remains in this repository ledger rather than duplicating vault notes.

Read-only/application-source checks only. Run mutable tests solely in source isolation or the disposable purchase-product stack. Existing application Local / Cloud data is not a fixture.
