import type { CanonicalSubscriptionStatus } from "../../core/ids.js";
import type { SubscriptionSnapshot } from "../../core/subscription.js";
import type { PlanChangePaymentStatus, SubscriptionDiscount } from "../contract.js";

export function dateOrNull(value: unknown): Date | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function metadataValue(metadata: unknown, key: string): string | undefined {
  if (!metadata || typeof metadata !== "object") return undefined;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    !/\s/.test(value)
    ? value
    : undefined;
}

export function mapDodoStatus(
  sourceStatus: string,
  eventType: string,
): CanonicalSubscriptionStatus {
  const status = sourceStatus.toLowerCase();
  if (status === "active") return "active";
  if (status === "on_hold" || status === "paused") return "past_due";
  if (status === "cancelled") return "cancelled";
  if (status === "expired" || status === "failed") return "expired";
  if (status === "pending") return "pending";
  if (eventType === "subscription.on_hold") return "past_due";
  return "pending";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the subscription's free trial ends. Dodo's subscription object has no
 * trial end and stays `active` during a trial: it sends `trial_period_days`
 * and `created_at`, so the end is `created_at` plus those days. An explicit
 * `trial_end` or `trial_ends_at` wins when present.
 */
export function dodoTrialEnd(data: Record<string, unknown>): Date | null {
  const explicit = dateOrNull(data?.trial_end ?? data?.trial_ends_at);
  if (explicit) return explicit;
  const days = Number(data?.trial_period_days ?? 0);
  const createdAt = dateOrNull(data?.created_at);
  if (!createdAt || !Number.isFinite(days) || days <= 0) return null;
  return new Date(createdAt.getTime() + days * DAY_MS);
}

function dodoRecurringPrice(
  data: Record<string, unknown>,
): SubscriptionSnapshot["recurringPrice"] {
  const amountMinor = data?.recurring_pre_tax_amount;
  const currency = data?.currency;
  if (typeof amountMinor !== "number" || typeof currency !== "string") return null;
  return {
    amountMinor,
    currency: currency.toUpperCase(),
    discounts: normalizeDodoDiscounts(data.discounts).map(
      ({ type, amount, cyclesRemaining }) => ({ type, amount, cyclesRemaining }),
    ),
  };
}

export function normalizeDodoSubscription(
  data: Record<string, unknown>,
  eventType: string,
  observedAt: Date,
  providerOccurredAt: Date | null,
): SubscriptionSnapshot {
  const status = mapDodoStatus(String(data?.status ?? "pending"), eventType);
  const trialEndsAt = dodoTrialEnd(data);
  const canonicalStatus: CanonicalSubscriptionStatus =
    status === "active" && trialEndsAt && trialEndsAt > observedAt
      ? "trialing"
      : status;
  const metadata = data?.metadata;
  return {
    provider: "dodo",
    providerCustomerId: String(
      (data?.customer as { customer_id?: string } | undefined)?.customer_id ??
        data?.customer_id ??
        "",
    ),
    providerSubscriptionId: String(data?.subscription_id ?? data?.id ?? ""),
    providerProductId: String(data?.product_id ?? ""),
    status: canonicalStatus,
    currentPeriodStartsAt: dateOrNull(
      data?.previous_billing_date ?? data?.current_period_start,
    ),
    currentPeriodEndsAt: dateOrNull(
      data?.next_billing_date ?? data?.current_period_end,
    ),
    paidThroughAt: dateOrNull(
      data?.next_billing_date ?? data?.current_period_end ?? data?.expires_at,
    ),
    trialEndsAt,
    cancelAtPeriodEnd: Boolean(data?.cancel_at_next_billing_date),
    providerOccurredAt,
    providerVersion: typeof data?.updated_at === "string" ? data.updated_at : null,
    observedAt,
    metadata: {
      checkoutAttemptId: metadataValue(metadata, "checkoutAttemptId"),
      catalogKey: metadataValue(metadata, "catalogKey"),
    },
    recurringPrice: dodoRecurringPrice(data),
  };
}

export function mapDodoHttpError(
  status: number,
): "invalid" | "unauthorized" | "conflict" | "rate_limited" | "unavailable" {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if (status >= 400 && status < 500) return "invalid";
  return "unavailable";
}

/** Dodo payment statuses: only `succeeded`, `failed` and `cancelled` are final. */
export function mapDodoPaymentStatus(status: string): PlanChangePaymentStatus {
  const value = status.toLowerCase();
  if (value === "succeeded") return "succeeded";
  if (value === "failed" || value === "cancelled") return "failed";
  return "pending";
}

export function normalizeDodoDiscounts(value: unknown): SubscriptionDiscount[] {
  if (!Array.isArray(value)) return [];
  const discounts: SubscriptionDiscount[] = [];
  for (const row of value as Array<Record<string, unknown>>) {
    const code = row?.code;
    const amount = Number(row?.amount);
    if (typeof code !== "string" || code.length === 0 || !Number.isFinite(amount)) {
      continue;
    }
    const cycles = row.cycles_remaining;
    discounts.push({
      code,
      type: row.type === "percentage" ? "percentage" : "flat",
      amount,
      cyclesRemaining: typeof cycles === "number" ? cycles : null,
    });
  }
  return discounts;
}
