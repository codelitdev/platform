---
"@codelitdev/billing": minor
---

Preview plan changes, apply discount codes to them, and settle plan changes whose payment failed.

- `previewPlanChange` prices a plan change without making it: the amount due now, the new recurring price, and which discounts the subscription has now and keeps on the new plan. It runs the same checks as `startPlanChange` and consumes no grant.
- `startPlanChange` takes `discountCodes` (sent to the provider; an array replaces the subscription's discounts, `[]` removes them, and leaving it out keeps the provider's own carry-over rules) and `expectedAmountDueMinor` (the previewed amount; the change is priced again and refused with `plan_change_quote_changed` if it differs). Bad codes fail with `discount_invalid`.
- A pending immediate plan change now settles from its payment. Reconciliation and subscription webhooks ask the provider for the payment's status: a failed payment ends the change as `failed` (`lastError: "payment_failed"`), so it no longer blocks later changes with `plan_change_pending`. Dodo payment failures (`payment.failed`, `payment.cancelled`) are routed to their subscription for this.
- A request the provider rejects outright (a 4xx) fails the attempt at once instead of leaving it `creating` behind a retry job that could never succeed.
- `cancelPlanChange` cancels a change scheduled for the next billing date with the provider. An immediate change can't be called back while its payment is in progress (`plan_change_payment_in_progress`).
- `settlePlanChange` (engine) and `createOperations().settlePlanChange` (audited operator path) check a live plan change with the provider now.
- Dodo: plan changes scheduled for the next billing date now work. Dodo accepts only `full_immediately` proration with `effective_at: next_billing_date`, so the adapter sends that for scheduled changes (nothing is billed now; the new price is charged at renewal). Before this, every scheduled change was refused with a 422.
- Dodo: a preview's kept discount comes from `new_plan.discount_id`. Dodo's `new_plan.discounts` repeats the subscription's current discounts even when the change drops them. A scheduled change's quote has nothing due now and starts at the current renewal date.
- Provider adapters gain optional `previewSubscriptionPlanChange`, `retrievePlanChangePayment` and `cancelScheduledPlanChange`, and the `planChangeDiscounts` capability. The Dodo and fake adapters implement them.

### Product changes

Regenerate the billing schema (`codelit-billing generate --config billing.config.ts`) and generate a migration. It adds a nullable `discount_codes text[]` column to `billing_plan_change_attempts`. Map the new error codes (`discount_invalid`, `plan_change_quote_changed`, `plan_change_payment_in_progress`, `plan_change_not_cancellable`) in your API.
