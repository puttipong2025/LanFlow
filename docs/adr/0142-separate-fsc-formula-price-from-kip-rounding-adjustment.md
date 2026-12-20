# 0142 — Separate FSC formula price from the kip rounding adjustment

Superseded on 2026-12-20 by [ADR 0143](0143-round-purchase-kip-cash-only.md) before implementation.

The original proposal kept the FSC premium separate while adjusting each line price to reach a rounded payment. The user clarified that the goal was to make cash payouts easier when small banknotes are scarce. ADR 0143 preserves the original prices and rounds only the kip payment.
