# ADR 0025: Preview plan changes and settle them from their payment

Status: accepted  
Date: 2026-12-27

## Context

A SendLit organization on a Pro subscription with a 100% discount upgraded to
Business. `startPlanChange` called Dodo's change-plan without discount codes,
and Dodo drops a discount on a plan change unless the discount has
`preserve_on_plan_change` and covers the new product. The customer was charged
the full prorated Business price, about $116, with no amount shown first.

The customer stopped the debit at their bank. Dodo kept the old plan
(`on_payment_failure: prevent_change`), but the engine never moved the attempt
out of `pending`: nothing marked a plan change `failed`, stuck-work discovery
skipped `pending` attempts without an error, and payment events were ignored.
The organization would have been blocked from every later plan change with
`plan_change_pending`.

## Decision

- **Preview.** Adapters may implement `previewSubscriptionPlanChange`, which
  takes the same inputs as `changeSubscriptionPlan` and returns a
  provider-neutral quote: amount due now, tax, the new recurring amount, and
  the subscription's current discounts and those it has on the new plan. The
  engine's `previewPlanChange` runs the same checks as `startPlanChange`
  (shared `preparePlanChange`), so a preview never allows what a start refuses.
  It consumes no grant; the product authorizes the caller.
- **Quote check.** Providers don't return a binding quote ID (Dodo doesn't), so
  `startPlanChange` takes `expectedAmountDueMinor` and prices the change again
  before creating the attempt. A different amount is
  `plan_change_quote_changed`, with the new quote in the error's details. The
  remaining window is the time between that re-price and the change itself.
- **Discount codes.** `discountCodes` follows Dodo's semantics, which are
  provider-neutral enough: `null` sends nothing and the provider's carry-over
  rules apply; an array replaces the subscription's discounts. The codes are
  stored on the attempt (`discount_codes text[]`), so a retry by the
  reconciliation worker sends the same request. Only adapters with the
  `planChangeDiscounts` capability accept codes. When a preview with codes is
  rejected, the engine prices again without them; if that succeeds the codes
  were the problem (`discount_invalid`). Products decide whether to carry
  discounts forward; the engine never copies them on its own, because an
  introductory discount shouldn't follow a customer to a pricier plan.
- **Settling from the payment.** Adapters may implement
  `retrievePlanChangePayment`, which reports `pending`, `succeeded` or
  `failed`. A pending immediate change with a payment ID is now stuck work: the
  reconciliation job asks for the payment's status, fails the change on
  `failed`, re-reads the subscription on `succeeded`, and otherwise touches the
  attempt so it is checked again only after the stale interval. Subscription
  webhooks run the same check, and the Dodo adapter routes `payment.failed` and
  `payment.cancelled` events of a subscription to that subscription so failures
  settle within seconds.
- **Definite rejections.** A 4xx from the provider on `changeSubscriptionPlan`
  fails the attempt at once (`provider_invalid`) instead of queueing a retry
  that would quarantine and leave the attempt blocking later changes.
- **Cancelling.** `cancelPlanChange` cancels a change scheduled for the next
  billing date with the provider (`cancelScheduledPlanChange`). An immediate
  change can't be recalled while its payment is in progress: Dodo has no way to
  void a payment in flight, and marking the attempt failed locally would
  quarantine the subscription's webhooks if the payment then succeeded.
  Cancellation reuses the `plan_change` grant and records a cancelled change as
  `failed` with `lastError: "plan_change_cancelled"`, so the status set and its
  check constraint don't change.

## Consequences

- Products must regenerate the billing schema and migrate (one nullable column).
- If a provider retries a payment the engine already saw fail and that retry
  succeeds, the plan change arrives with no live attempt and the subscription's
  webhook is quarantined for an operator, as before this change.
- Lemon Squeezy implements none of the new optional methods: its changes apply
  at once with no separate payment, and it can't preview or take codes.
