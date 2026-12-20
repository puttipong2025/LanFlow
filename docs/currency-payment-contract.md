# Unified THB/LAK payment contract

Approved scope and implementation reference, 2026-12-04. Rollout evidence is in `currency-payment-verification-20261204.md`; this document does not claim Local-main or Cloud deployment.

## Source ownership and amounts

The existing income/expense route owns ordinary cash entries and exchanges. Purchase owners remain rubber, cassava and dried cassava bills. Sales remain one income header with ordered product lines and their original stock owner. There is no separate LAK route or source picker.

`currencyPayment` is stored on the source header. It contains kind (`direct`, `bill`, `exchange`), mode (`baht`, `kip`, `mixed`), immutable transaction rate, optional branch rate revision, actual `baht` and `kip`, `kipBeforeRounding`, `roundingDifference`, and exchange direction where applicable. The source revision is also the payment revision: each accepted change advances that single source revision, and receipt caches use it. No independent payment record or second stock/cash source is created.

- Ordinary cash: enter native amounts directly; business reference THB is `baht + kip/rate`, rounded half up to two decimal places. It is not additional THB cash. Direct LAK is an integer and is never rounded to a denomination.
- Purchase/sale source value retains its existing THB calculation. THB-only pays the whole source amount, LAK-only converts the whole amount, and mixed enters THB and converts the remainder. Sale allocations and unmarked legacy purchase allocations round LAK to the nearest 500, halfway up. New purchase allocations use `kipRoundingStep: 5000` and round LAK to the nearest 5,000, halfway up. The signed difference and pre-rounding value are retained. Purchase row prices, average price, FSC formula and bill value stay unchanged.
- Exchange: one existing income/expense header has opposing native legs. THB out/LAK in is an expense direction; THB in/LAK out is an income direction. Custom per-entry rate is allowed. Approval checks the THB leg once. It is excluded from operating expense and bonus expense sources.
- Amount boundaries: THB/reference up to 999,999,999.99; LAK up to 999,999,999,999; rate `(0, 999999]`, up to four decimals. Decimal arithmetic uses integers in the client and PostgreSQL numeric on the server. Binary noise in computed metadata is canonicalized within 0.0002 LAK; actual native amounts must match exactly.
- A positive direct LAK amount may legitimately round to zero THB reference. The zero exception validates the complete currency payload and branch rate history; ordinary zero cash entries remain invalid. Zero-price sales keep their existing giveaway behavior and can reconcile an earlier payment to zero THB.

Purchase 5,000 rounding is implemented by `20261220010000_purchase_kip_cash_rounding.sql`. Both source writes and pending-approval inserts validate the marker against the source type. Sale, exchange and direct entries reject that marker. Old queued commands and approvals without it retain 500 rounding. Reconfirming an unchanged legacy allocation preserves its stored result. An existing marked kip allocation cannot silently downgrade to an unmarked kip allocation. Rollout details and Local verification are recorded in `purchase-kip-rounding-verification.md`.

When purchase rounding yields zero LAK, the payment form shows a remedy and prevents confirmation. Kip-only asks for a different method. Mixed asks to reduce the THB portion or change the method. No minimum payment is added automatically.

## Commands, approval and locks

Use existing actor/branch authorization, command identities, expected source revision, queues and receipts. The full submitted currency payload is bound to the command identity. An exact retry returns its existing result; a changed payload under the same identity conflicts. Normalized server-owned sale approval snapshots receive a separate fingerprint so approval can replay their authoritative product lines without weakening the submitted-command check.

Pending edits retain the original source, stock and both native legs. New pending entries have neither cash leg. Approval applies the source and native allocation atomically; rejection/cancellation retains the original. Confirmed currency corrections with unchanged source value require approval even if ordinary threshold/date rules do not match. First selection from the default THB bill uses the owner's usual rules. Source-value changes require a reconciled allocation before persistence and the original approval rules still apply.

A confirmed receipt replaces the allocation and discards any derived cash effects from the previous cached row; native display then derives amounts from the confirmed revision. Matching income/cash-delete approval acknowledgements invalidate dashboard snapshots, money history and branch summaries through existing query roots. Unconfirmed acknowledgements do not mark financial queries as changed.

Feed and offline-history rows validate any present cashEffects object: all four legs must be finite nonnegative numbers, THB at two decimal places and LAK integers. Legacy rows may omit the field; malformed effects fail the page contract and cannot replace a valid offline copy. Daily aggregate effects may exceed individual-payment caps and retain their original totals.

Report, active cash-count, transfer, stock and revision locks remain effective. Existing THB bank transfers cannot silently replace a confirmed LAK allocation: such purchase sources are blocked in the picker and by a database trigger. Correct the allocation through approval before using the old THB transfer workflow; this release does not add LAK bank transfers.

Sync, background and approval-request HTTP bodies are limited to 1 MiB using the shared bounded UTF-8 reader. Oversized declared/chunked requests return 413; malformed UTF-8 returns 400 before parsing or RPC. Native THB/LAK and rate inputs must round-trip at their declared decimal precision; metadata tolerance does not permit fractional native LAK. Settings GET validates enabled rates; settings PATCH distinguishes missing branches (404), conflicts (409), permission failures (403), invalid values (400) and unavailable upstream services (503).

Approval-decision bodies use the same strict reader with an 8 KiB budget. Entry/detail/edit/PDF and sale/general persistence continuations are fenced by the existing account/branch context identity, including leaving and returning to the same branch. A navigation change suppresses obsolete UI completion, while previously authorized commands retain their normal server/queue lifecycle.

## Visibility, cache and offline operation

One branch switch hides new LAK/mixed/exchange actions and LAK cash-count inputs. Existing and new branches default off. Managers use the existing Super Admin/System Manager permission boundary for branch rate/switch settings; approval thresholds stay in the existing income/expense settings. The unit is always `1 THB = N LAK`.

Revisioned settings cache is account/branch scoped and prevents an older tab from overwriting a newer receipt. Each payment retains its rate snapshot and registered branch revision; cached valid rates can be submitted after the master rate changes. Existing confirmed entries preserve their rate when edited.

The settings form requires a validated current read before enabling writes. Ambiguous PATCH outcomes are reconciled by reading once, without automatic PATCH replay; matching values acknowledge recovery only after a revision advance. Explicit conflicts stay open for review. Failed current/recovery reads and permission/missing-branch failures clear the writable draft. Validated settings reads and confirmed receipts are stored through the existing owner/branch revision cache for offline bootstrap; the live branch UI still applies changes on reload.

Ordinary creates and purchase creates retain the existing offline queue restrictions. Purchase source forms collect the complete THB/LAK allocation before their single local commit: cancelling payment selection creates no source or update. The dedicated payment action can replace a new unsubmitted local create, using its expected queue snapshot and the existing atomic compare-and-swap; once submission starts or central acceptance is known, it cannot replace that command. Synced updates require online access; sales require online stock checks; exchanges start online. A confirmed command whose response is lost remains in the existing queue for receipt recovery. No new IndexedDB store, database version, poller or synchronization system is introduced (DB version 12).

Hiding UI never removes native history, reports, confirmed receipt amounts or queued commands. Existing currency entries remain editable through the normal edit action with their stored allocation. When a hidden branch has a nonzero LAK system balance, a temporary cash-count reveal applies only to that session and does not modify branch settings. Opening LAK funds use a normal approved income/expense entry; migrations do not invent an opening cash amount.

## Receipts and read models

Generic cash and sale PDFs are manual row actions only, never automatic. Payment dialogs contain no PDF button. Sale PDFs keep product lines and one actual-received block, with no repeated grand-total box. Purchase PDFs retain their source template with a compact actual-payment block. Eligible purchase creates and online edits share an immutable local receipt once after the complete source/payment command is stored, without waiting for synchronization, central numbering, or a confirmed payment receipt. Price/date/time/unknown-policy gates and confirmed-currency-correction approval still prevent premature sharing. Replay, navigation, reload or reopening history never starts retrospective automatic sharing.

Purchase receipts use a share-only delivery path, including manual sharing: unsupported or failed native handoff never downloads automatically. A prepared-file retry uses a fresh user click without saving again. Native cancellation retains a quiet retry action; sharing failures explain the next action. Cancelling or failing to share does not roll back the saved command. Other document owners keep their existing delivery policy. ADR 0129 and `purchase-payment-offline-share-verification-20261204.md` record this follow-up and its evidence.

Operational purchase rows keep existing daily grouping by product. Native balances, dashboard and cash-count snapshots use actual cash, not business reference THB. Reports retain one seven-column ledger: date, number, detail, income THB, expense THB, income LAK, expense LAK. Mixed and exchange entries remain one row. Opening/closing balances stay separate by currency and opening rows do not increase the business item count. Preview, print and searchable PDF share the presentation contract.

THB ledger totals accumulate integer satang before converting for presentation, avoiding repeated floating-point additions on large valid ledgers. Sale detail responses reject any present malformed payment or a non-bill allocation; only null/missing historical allocation may take the legacy THB receipt fallback.

Cash counts use one session with THB keys unchanged and eight `kip_<denomination>` keys for 500/1k/2k/5k/10k/20k/50k/100k. System, actual and discrepancy totals are separate. The original four bank-evidence fields and workflow remain unchanged. No new Telegram behavior is included.
