import type { Clock } from "../core/clock.js";
import type { BillingInterval, CanonicalSubscriptionStatus } from "../core/ids.js";
import type {
  SubscriptionSnapshot,
  VerifiedWebhookEnvelope,
} from "../core/subscription.js";

export type BillingProductSnapshot = {
  provider: string;
  providerProductId: string;
  currency: string;
  amountMinor: number;
  interval: BillingInterval;
};

export type BillingCustomer = {
  provider: string;
  providerCustomerId: string;
};

export type Checkout = {
  provider: string;
  providerCheckoutSessionId: string;
  checkoutUrl: string;
};

export type PortalSession = {
  provider: string;
  portalUrl: string;
};

export type SubscriptionPlanChangeInput = {
  providerSubscriptionId: string;
  targetProviderProductId: string;
  effectiveAt: "immediately" | "next_billing_date";
  prorationMode: "prorated_immediately" | "do_not_bill";
  idempotencyKey: string;
  /**
   * Discount codes for the new plan. Omitted or `null`: none are sent and the
   * provider's own carry-over rules apply. An array replaces the
   * subscription's discounts; an empty one removes them. Only adapters with
   * the `planChangeDiscounts` capability accept codes.
   */
  discountCodes?: string[] | null;
};

export type SubscriptionPlanChangePreviewInput = Omit<
  SubscriptionPlanChangeInput,
  "idempotencyKey"
>;

/** A discount on a subscription, as the provider reports it. */
export type SubscriptionDiscount = {
  code: string;
  type: "percentage" | "flat";
  /** Basis points for `percentage` (1000 = 10%), minor currency units for `flat`. */
  amount: number;
  /** Billing cycles left, or `null` when it does not run out. */
  cyclesRemaining: number | null;
};

/** What a plan change would cost, priced by the provider without changing anything. */
export type SubscriptionPlanChangeQuote = {
  provider: string;
  currency: string;
  /**
   * Charged when the change is confirmed, tax included. 0 when nothing is
   * due, which is always the case for a change scheduled for the next
   * billing date.
   */
  amountDueNowMinor: number;
  taxDueNowMinor: number | null;
  /** The new plan's price each period after its discounts, before tax. */
  recurringAmountMinor: number | null;
  /**
   * When the new plan is next billed: after an immediate change, the end of
   * the new period; for a scheduled change, the renewal at which it starts.
   */
  nextBillingAt: Date | null;
  /** Discounts on the subscription now. */
  currentDiscounts: SubscriptionDiscount[];
  /** Discounts the subscription keeps or gets on the new plan. */
  newDiscounts: SubscriptionDiscount[];
};

/** Where an immediate plan change's payment stands. */
export type PlanChangePaymentStatus = "pending" | "succeeded" | "failed";

export type SubscriptionPlanChangeResult = {
  provider: string;
  providerPaymentId: string | null;
  paymentUrl: string | null;
};

export type RawWebhookRequest = {
  body: string;
  headers: Record<string, string>;
};

export type MutationRecovery = "idempotency_key" | "lookup" | "unsupported";

export type ProviderCapabilities = {
  planChanges: boolean;
  intervalChanges: boolean;
  portalPlanChanges: boolean;
  portalIntervalChanges: boolean;
  proratedPlanChanges: boolean;
  /**
   * The provider picks the customer during checkout, so a new subscription can
   * name a customer other than the one the checkout was created for.
   */
  checkoutAssignsCustomer?: boolean;
  /**
   * A change to another billing interval starts a new period and bills at
   * once, so `do_not_bill` cannot be honoured across intervals.
   */
  intervalChangesBillImmediately?: boolean;
  /** Plan changes take effect at once; `next_billing_date` is not supported. */
  immediatePlanChangesOnly?: boolean;
  /** `changeSubscriptionPlan` and its preview accept `discountCodes`. */
  planChangeDiscounts?: boolean;
  mutationRecovery: {
    createCustomer: MutationRecovery;
    createCheckout: MutationRecovery;
    planChange: MutationRecovery;
    cancellation: MutationRecovery;
  };
};

export type CreateCustomerInput = {
  email: string;
  name?: string | null;
  idempotencyKey: string;
};

export type CreateCheckoutInput = {
  productId: string;
  currency: string;
  customerId: string;
  payerEmail: string;
  returnUrl: string;
  cancelUrl?: string;
  attemptId: string;
  catalogKey: string;
  trialDays: number;
  idempotencyKey: string;
  /** When the checkout attempt expires. Adapters that can, close the provider checkout then. */
  expiresAt?: Date;
};

export type CheckoutSessionSnapshot = {
  provider: string;
  providerCheckoutSessionId: string;
  paymentId: string | null;
  subscriptionId: string | null;
};

export interface BillingProviderAdapter {
  readonly provider: string;
  readonly capabilities: ProviderCapabilities;
  createCustomer(input: CreateCustomerInput): Promise<BillingCustomer>;
  createCheckout(input: CreateCheckoutInput): Promise<Checkout>;
  createPortalSession(input: {
    customerId: string;
    returnUrl: string;
  }): Promise<PortalSession>;
  changeSubscriptionPlan(
    input: SubscriptionPlanChangeInput,
  ): Promise<SubscriptionPlanChangeResult>;
  /**
   * Prices a plan change without making it. Same inputs as
   * `changeSubscriptionPlan`. Adapters that cannot preview leave it out.
   */
  previewSubscriptionPlanChange?(
    input: SubscriptionPlanChangePreviewInput,
  ): Promise<SubscriptionPlanChangeQuote>;
  /**
   * Reports whether the payment an immediate plan change created succeeded,
   * failed, or is still being processed. Adapters that cannot tell leave it
   * out, and such changes settle only through subscription snapshots.
   */
  retrievePlanChangePayment?(paymentId: string): Promise<PlanChangePaymentStatus>;
  /**
   * Cancels a plan change scheduled for the next billing date. Adapters that
   * cannot leave it out.
   */
  cancelScheduledPlanChange?(subscriptionId: string): Promise<void>;
  /**
   * Schedules cancellation at the end of the paid period. The subscription
   * keeps its status until then, and its snapshot reports
   * `cancelAtPeriodEnd: true`.
   */
  cancelSubscription(subscriptionId: string, idempotencyKey: string): Promise<void>;
  /** Clears a scheduled cancellation, so the subscription renews again. */
  resumeSubscription(subscriptionId: string, idempotencyKey: string): Promise<void>;
  retrieveProduct(productId: string): Promise<BillingProductSnapshot>;
  retrieveSubscription(subscriptionId: string): Promise<SubscriptionSnapshot>;
  retrieveCheckoutSession(checkoutSessionId: string): Promise<CheckoutSessionSnapshot>;
  parseWebhook(input: RawWebhookRequest): Promise<VerifiedWebhookEnvelope>;
}

export type LemonSqueezyBillingProviderOptions = {
  apiKey: string;
  /** The product's store. Webhooks and subscriptions from other stores are ignored or rejected. */
  storeId: string;
  /** Signing secrets of the store's webhook; older ones may stay during rotation. */
  webhookSecrets: Array<{
    version: string;
    secret: string;
    expiresAt?: Date | null;
  }>;
  requestTimeoutMs?: number;
  /** Default `https://api.lemonsqueezy.com/v1`. */
  apiBaseUrl?: string;
  /** Override for tests. */
  fetch?: typeof fetch;
  clock: Clock;
};

export type DodoBillingProviderOptions = {
  apiKey: string;
  environment: "test_mode" | "live_mode";
  webhookSecrets: Array<{
    version: string;
    secret: string;
    expiresAt?: Date | null;
  }>;
  requestTimeoutMs?: number;
  /**
   * The Dodo brand this product sells under. Dodo delivers every event of the
   * business to every webhook endpoint, so events whose `brand_id` names
   * another brand are recorded as ignored instead of being processed. Events
   * without a `brand_id` are processed as before.
   */
  brandId?: string;
  clock: Clock;
};

export type { CanonicalSubscriptionStatus };
