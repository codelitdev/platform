---
"@codelitdev/billing": minor
---

Report what a subscription renews at, after its discounts.

- `commercialState` returns `recurringAmountMinor`: the paid subscription's price each period after discounts and before tax, in its offer's currency. It is `null` when the provider hasn't reported it; show the offer's price then. Before this, a product could only show the list price to a customer paying with a discount code.
- Subscription snapshots carry an optional `recurringPrice`. The Dodo and fake adapters fill it in; Lemon Squeezy doesn't.
- A changed price alone is not a material projection: it adds no projection version, audit entry or effect.

### Product changes

Regenerate the billing schema (`codelit-billing generate --config billing.config.ts`) and generate a migration. It adds a nullable `recurring_amount_minor integer` column to `billing_subscriptions`. Existing subscriptions get their value at their next webhook or reconciliation.
