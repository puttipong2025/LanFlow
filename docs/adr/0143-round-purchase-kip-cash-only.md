# 0143 — Round the kip cash payment on purchase bills

Accepted on 2026-12-20. Implemented and verified on disposable Local databases. Cloud rollout is pending. Supersedes [ADR 0142](0142-separate-fsc-formula-price-from-kip-rounding-adjustment.md). Evidence is in [the verification report](../purchase-kip-rounding-verification.md).

Small banknotes can be hard to obtain. On new kip-only and mixed purchase payments, round the converted kip portion to the nearest 5,000 LAK, with ties upward. Keep the THB portion entered by the operator, the source bill value, all line prices and the FSC entitlement unchanged. A zero rounded kip amount requires a change to the payment split or method before confirmation.

Record the signed rounding difference with the payment. Cash balances and the existing receipt payment block use actual amounts paid. Existing confirmed payments keep their original amounts. See the [implementation plan](../mixed-payment-kip-price-adjustment-plan.md) for compatibility checks and acceptance examples.
