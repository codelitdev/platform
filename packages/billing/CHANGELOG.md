# @codelitdev/billing

## 0.25.0

### Minor Changes

- 2e4b743: Report what a subscription renews at, after its discounts.
  
  - `commercialState` returns `recurringAmountMinor`: the paid subscription's price each period after discounts and before tax, in its offer's currency. It is `null` when the provider hasn't reported it; show the offer's price then. Before this, a product could only show the list price to a customer paying with a discount code.
  - Subscription snapshots carry an optional `recurringPrice`. The Dodo and fake adapters fill it in; Lemon Squeezy doesn't.
  - A changed price alone is not a material projection: it adds no projection version, audit entry or effect.
  
  ### Product changes
  
  Regenerate the billing schema (`codelit-billing generate --config billing.config.ts`) and generate a migration. It adds a nullable `recurring_amount_minor integer` column to `billing_subscriptions`. Existing subscriptions get their value at their next webhook or reconciliation.

## 0.24.0

No changes in this release.

## 0.23.0

No changes in this release.

## 0.22.0

### Minor Changes

- a263019: Preview plan changes, apply discount codes to them, and settle plan changes whose payment failed.
  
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

## 0.21.0

No changes in this release.

## 0.20.0

### Minor Changes

- 184c323: Keep a checkout's free trial when the checkout is created again after a failure.
  
  `startCheckout` now saves `trialDays` on the checkout attempt (a new `trial_days` column on `billing_checkout_attempts`, default 0). When the provider times out and the reconciliation worker creates the provider checkout, or a checkout is reopened, the saved trial is used. Before, the worker always sent `trialDays: 0`, so an account that should have had a trial was charged at once. A checkout with a different `trialDays` is now a separate request instead of reusing the open one, and a negative or fractional `trialDays` fails with `invalid_trial_days`.
  
  To upgrade, regenerate the billing schema (`codelit-billing generate --config billing.config.ts`) and generate a migration. It adds the `trial_days` column and its `>= 0` check.
  
  The Dodo adapter now recognizes a trial. Dodo keeps a trialing subscription `active` and sends `trial_period_days` and `created_at`, not a trial end, so the adapter used to report it as paid with no trial. It now takes the trial end as `created_at` plus `trial_period_days` (an explicit `trial_end` still wins) and reports the subscription as `trialing` until then.

## 0.19.0

No changes in this release.

## 0.18.0

No changes in this release.

## 0.17.0

No changes in this release.

## 0.16.0

No changes in this release.

## 0.15.0

No changes in this release.

## 0.14.1

No changes in this release.

## 0.14.0

No changes in this release.

## 0.13.0

### Minor Changes

- 9bd9dd6: Choose the payment provider and catalog from env settings, so a product switches between Dodo and Lemon Squeezy without code changes.
  
  - `@codelitdev/billing/providers/env`: `readBillingProviderEnv(env, { offers })` reads `BILLING_PROVIDER`, the catalog revision, currency and each offer's amount and product ID, and checks each provider's credentials. It returns null when `BILLING_PROVIDER` is unset, and names the setting when one is missing or invalid.
  - A provider other than the checkout one stays connected while its credentials are set, so its subscribers keep working after a switch.
  - `createBillingProvidersFromEnv(providers, env, clock)` loads each adapter only when used. `dodoOptionsFromEnv` and `lemonSqueezyOptionsFromEnv` build the options alone.

## 0.12.0

### Minor Changes

- 9c87a66: Add plan limits, end every paid status at its paid-through date, and check that Lemon Squeezy variants belong to the configured store.
  
  - `planLimits` at `createBilling`, read with `getLimit()` and `limits()`. Every plan declares the same keys; `null` is unlimited; an undeclared key throws; `oss` mode is unlimited; a read error throws.
  - `active`, `trialing` and `past_due` now stop granting their plan once `paidThroughAt` plus `entitlementGraceMs` (default seven days) has passed, so a lost provider webhook can't keep an entity entitled for good.
  - Lemon Squeezy `paused` subscriptions no longer grant a plan (they map to `cancelled` and resume to `active`).
  - Lemon Squeezy `retrieveProduct` rejects a variant from another store on the same account (`provider_product_wrong_store`). Checkout would otherwise sell in that store and its webhooks would be ignored.

## 0.11.0

### Minor Changes

- d698e6a: `createBilling` takes `planFeatures`, the feature keys each paid plan includes (for example `{ business: ["learner_sso"] }`), and the engine gains `hasFeature(billableEntityId, feature)`. In `cloud` mode it is true only when the entity's entitled paid plan (the same rules as `commercialState().activePaidPlan`) includes the feature. In `oss` mode it is always true. An unknown feature, no paid plan, or any error reading state is false. In `cloud` mode a `planFeatures` key with no offer throws `plan_features_invalid`.
  
  **Product changes for this release**
  
  - Declare `planFeatures` and gate features with `billing.hasFeature(...)` instead of keeping a separate plan-to-feature map. Plans do not inherit, so list a feature on every plan that includes it.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.2

No changes in this release.

## 0.8.1

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.2

No changes in this release.

## 0.4.1

No changes in this release.

## 0.4.0

### Minor Changes

- 7b4a9ad: The engine now owns the lifecycle mechanics that products re-implemented (ADR 0011).
  
  - `runReconciliationBatch` first queues stuck checkouts, interrupted plan changes, and subscriptions not reconciled recently. Thresholds are set with `createBilling({ reconciliation })`; pass `discover: false` to skip.
  - A cancellation scheduled for the period end stops counting as paid once `paidThroughAt` passes. `commercialState` re-checks the clock, `runDeadlineBatch` releases the subscription and queues a reconciliation, and `startCheckout` releases a lapsed entitlement itself.
  - `commercialState(entityId, { transaction })` reads inside the caller's transaction; the Drizzle store locks the rows it reads.
  - `cancel`, `resumeCancellation`, and `startPlanChange` read the subscription back from the provider, so read models update before the webhook arrives.
  - `billing.store` is internal.
  
  **Product changes for this release**
  
  - Remove product sweeps that query billing tables to queue reconciliation, and product expiry checks for paid access.
  - Decide paid access from `commercialState`, inside your transaction when you reserve quota, instead of copying it into product tables or reading billing tables.
  - Stop reading or writing billing state through `billing.store`.
  - Custom `BillingStore` implementations must add `listUnreconciledSubscriptions`, `listStuckCreatingCheckouts`, `listStuckPlanChanges`, and `runInTransaction`.
- 7b4a9ad: Cancelling a subscription now keeps it active until the end of the paid period (ADR 0010). Previously the Dodo adapter ended it immediately, so the customer lost the time they had paid for. `commercialState` reports `cancelAtPeriodEnd: true` and `paidThroughAt` while a cancellation is scheduled, and the new `resumeCancellation` clears it. While a worker is sending a retried cancellation, `resumeCancellation` fails with a retryable `operation_conflicted`, so the cancellation cannot land after the resume.
  
  **Product changes for this release**
  
  - Show the end date from `commercialState().paidThroughAt` when `cancelAtPeriodEnd` is true, and offer to resume.
  - Resume with `billing.resumeCancellation({ grant, entity, payer })`, using a `cancellation` grant. Do not start a new checkout while the subscription is still active.
  - Custom provider adapters must implement `resumeSubscription`, and `cancelSubscription` must schedule the cancellation at period end.
- 7b4a9ad: `createDodoBillingProvider` accepts an optional `brandId` (ADR 0009). When products share one Dodo business, Dodo sends every event to every webhook endpoint. With `brandId` set, a verified webhook whose `brand_id` names another brand is stored as `ignored` instead of being processed and quarantined. Webhooks without a `brand_id` are processed as before.
  
  **Product changes for this release**
  
  - Create the product's Dodo products under its own Dodo brand.
  - Pass that brand's ID as `brandId`, for example from a `DODO_BRAND_ID` environment variable.
- 7b4a9ad: Add a Lemon Squeezy provider adapter and subscription adoption (ADR 0014).
  
  - `@codelitdev/billing/providers/lemonsqueezy` exports `createLemonSqueezyBillingProvider({ apiKey, storeId, webhookSecrets })`. Catalog offers use Lemon Squeezy variant IDs. Webhooks from other stores are stored as `ignored`. A checkout offers only the chosen variant, so the buyer cannot switch plans on the Lemon Squeezy page.
  - `adoptProviderSubscription` (engine and `createOperations`) takes over a subscription created outside the engine, such as one started with the provider before the product used this package. The subscription's product must be in the active catalog revision.
  - `commercialState` reports the `provider` holding the paid subscription.
  - `resumeCancellation` accepts a subscription whose status is `cancelled` while its cancellation is only scheduled, which is how Lemon Squeezy reports it until the period ends.
  - Providers can declare `checkoutAssignsCustomer`. For those, the first subscription from a payer's checkout moves the payer's customer record to the customer the provider chose. Lemon Squeezy declares it, because its checkout can create a new customer.
  - Providers can declare `intervalChangesBillImmediately`. For those, `startPlanChange` with `do_not_bill` to another billing interval fails with `plan_change_not_supported` before the provider is called. Lemon Squeezy declares it, because such a change restarts and bills the period.
  - Providers can declare `immediatePlanChangesOnly`. For those, `startPlanChange` with `effectiveAt: "next_billing_date"` fails with `plan_change_not_supported` before an attempt is created. Lemon Squeezy declares it.
  - Plan changes back to an offer used before on the same subscription no longer fail with a database unique-key error. Each attempt now has its own idempotency key.
  - Requesting a catalog revision number that another provider already uses now fails with `catalog_revision_used_by_another_provider` instead of a database unique-key error.
  
  **Product changes for this release**
  
  - To switch to Lemon Squeezy, compose its adapter, set `checkoutProvider: "lemonsqueezy"`, use variant IDs in the catalog, and mount its webhook at `/webhooks/billing/lemonsqueezy`.
  - Turn off plan changes in the Lemon Squeezy store's customer portal settings. The engine quarantines a plan change it did not start.
  - Adopt existing provider subscriptions once with `adoptProviderSubscription` after the catalog is verified.
  - Code that builds `CommercialBillingState` objects, such as test fixtures, must add `provider`.
- 7b4a9ad: A payer can switch offers while a checkout is open.
  
  - `startCheckout` for another offer, such as yearly after monthly, now replaces the payer's own open checkout instead of failing with `checkout_pending` until it expires. The old checkout becomes `abandoned`. If it is paid anyway, it becomes `conflicted`; it grants access when nothing else does, and otherwise the second subscription is quarantined. Another payer's open checkout still returns `checkout_pending`.
  - An expired checkout for another offer or payer is no longer reopened for the new request.
  - `CreateCheckoutInput` gains an optional `expiresAt`. The Lemon Squeezy adapter sends it as the checkout's `expires_at`, so the old page stops working when the attempt expires. Dodo checkout sessions take no expiry.
  
  **Product changes for this release**
  
  - None required. A product that showed a message for `checkout_pending` when a person switched intervals can keep it for the other-payer case.

### Patch Changes

- 7b4a9ad: `FakeBillingProvider` takes an optional `provider` name, so tests can compose two providers. A new test covers serving subscriptions on one provider after checkout moves to another.

## 0.3.0

No changes in this release.

## 0.2.0

### Patch Changes

- 9bef99a: Ship the `codelit-billing` CLI through a committed `bin/codelit-billing.js` shim so workspace installs link the command before `dist/` is built.

## 0.1.0

### Patch Changes

- Publish the existing Billing package as a stable release.
