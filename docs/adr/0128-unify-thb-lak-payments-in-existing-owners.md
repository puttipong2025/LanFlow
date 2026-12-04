# 0128 — Keep THB/LAK payments in existing source owners

Status: accepted product/design decision, 2026-12-04. Deployment is tracked separately.

The latest approved design uses the existing income/expense route, purchase source headers and sale parent/lines, with a currency allocation on each header. It supersedes earlier proposals for a separate LAK route, a source picker, a separate LAK report table and automatic generic/sale PDF sharing. ADRs 0122/0123 still govern separate actual balances and immutable transaction rates.

Using the existing source revision as the payment revision preserves existing approval, stock, report locks and offline command ownership. A payment update creates no additional business expense or stock deduction. Exchanges are one command with opposing native legs and use the normal THB-based approval rules.

Implementation contract: `docs/currency-payment-contract.md`. Verification and rollout status: `docs/currency-payment-verification-20261204.md`. Migration/RLS/replay evidence must pass before release; a rendered UI or PDF does not establish database readiness.
