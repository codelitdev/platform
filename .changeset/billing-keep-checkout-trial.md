---
"@codelitdev/billing": minor
---

Keep a checkout's free trial when the checkout is created again after a failure.

`startCheckout` now saves `trialDays` on the checkout attempt (a new `trial_days` column on `billing_checkout_attempts`, default 0). When the provider times out and the reconciliation worker creates the provider checkout, or a checkout is reopened, the saved trial is used. Before, the worker always sent `trialDays: 0`, so an account that should have had a trial was charged at once. A checkout with a different `trialDays` is now a separate request instead of reusing the open one, and a negative or fractional `trialDays` fails with `invalid_trial_days`.

To upgrade, regenerate the billing schema (`codelit-billing generate --config billing.config.ts`) and generate a migration. It adds the `trial_days` column and its `>= 0` check.

The Dodo adapter now recognizes a trial. Dodo keeps a trialing subscription `active` and sends `trial_period_days` and `created_at`, not a trial end, so the adapter used to report it as paid with no trial. It now takes the trial end as `created_at` plus `trial_period_days` (an explicit `trial_end` still wins) and reports the subscription as `trialing` until then.
