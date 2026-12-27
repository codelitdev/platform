export const PLAN_CHANGE_STATUSES = [
  "creating",
  "pending",
  "succeeded",
  "failed",
  "conflicted",
] as const;

export type PlanChangeAttemptStatus = (typeof PLAN_CHANGE_STATUSES)[number];

export const PLAN_CHANGE_NONTERMINAL: ReadonlySet<PlanChangeAttemptStatus> = new Set([
  "creating",
  "pending",
]);

export type PlanChangeAttempt = {
  id: string;
  changeId: string;
  billableEntityId: string;
  subscriptionId: string;
  actorId: string;
  payerId: string;
  provider: string;
  idempotencyKey: string;
  currentCatalogRevision: number;
  currentPriceEntryId: string;
  currentPlan: string;
  currentInterval: "month" | "year";
  targetCatalogRevision: number;
  targetPriceEntryId: string;
  targetPlan: string;
  targetInterval: "month" | "year";
  targetOfferKey: string;
  effectiveAt: "immediately" | "next_billing_date";
  prorationMode: "prorated_immediately" | "do_not_bill";
  /**
   * Discount codes sent with the change. `null` sends none, so the provider's
   * own carry-over rules apply; an array replaces the subscription's
   * discounts, and an empty one removes them.
   */
  discountCodes?: string[] | null;
  status: PlanChangeAttemptStatus;
  lastError: string | null;
  providerPaymentId?: string | null;
  paymentUrlEncrypted?: string | null;
  completedAt?: Date | null;
};
