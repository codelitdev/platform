import type { Money } from "./money.js";
import type { SubscriptionRecurringPrice } from "./subscription.js";

/**
 * What a subscription renews at, after its discounts and before tax. `null`
 * when the provider doesn't say, or bills in another currency than `listPrice`.
 *
 * Dodo does not document whether its recurring amount includes discounts, so
 * both readings are handled: an amount that differs from the list price is
 * taken as final, and one equal to it gets the discounts applied.
 */
export function recurringAmountMinor(
  price: SubscriptionRecurringPrice | null | undefined,
  listPrice: Money,
): number | null {
  if (!price || !Number.isSafeInteger(price.amountMinor) || price.amountMinor < 0) {
    return null;
  }
  if (price.currency.toUpperCase() !== listPrice.currency.toUpperCase()) return null;
  if (price.amountMinor !== listPrice.amountMinor) return price.amountMinor;
  let amount = price.amountMinor;
  for (const discount of price.discounts) {
    // Used up: the next renewal no longer gets it.
    if (discount.cyclesRemaining !== null && discount.cyclesRemaining <= 0) continue;
    amount =
      discount.type === "percentage"
        ? Math.round((amount * (10_000 - discount.amount)) / 10_000)
        : amount - discount.amount;
  }
  return Math.max(0, amount);
}
