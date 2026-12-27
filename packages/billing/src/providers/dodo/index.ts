import DodoPayments from "dodopayments";
import type { Clock } from "../../core/clock.js";
import { BillingProviderError } from "../../core/errors.js";
import type {
  SubscriptionSnapshot,
  VerifiedWebhookEnvelope,
} from "../../core/subscription.js";
import type {
  BillingCustomer,
  BillingProductSnapshot,
  BillingProviderAdapter,
  Checkout,
  CheckoutSessionSnapshot,
  CreateCheckoutInput,
  CreateCustomerInput,
  DodoBillingProviderOptions,
  PlanChangePaymentStatus,
  PortalSession,
  ProviderCapabilities,
  RawWebhookRequest,
  SubscriptionDiscount,
  SubscriptionPlanChangeInput,
  SubscriptionPlanChangePreviewInput,
  SubscriptionPlanChangeQuote,
  SubscriptionPlanChangeResult,
} from "../contract.js";
import {
  dateOrNull,
  mapDodoHttpError,
  mapDodoPaymentStatus,
  normalizeDodoDiscounts,
  normalizeDodoSubscription,
} from "./normalize.js";

function providerError(error: unknown): BillingProviderError {
  const status = Number((error as { status?: number })?.status ?? 0);
  void error;
  return new BillingProviderError(mapDodoHttpError(status), "provider_request_failed");
}

/** Dodo reads an absent `discount_codes` as "keep discounts that carry over". */
function discountCodesParam(codes: string[] | null | undefined): {
  discount_codes?: string[];
} {
  return Array.isArray(codes) ? { discount_codes: codes } : {};
}

/**
 * Dodo accepts only `full_immediately` with `effective_at: next_billing_date`:
 * nothing is billed now and the new price is charged in full at renewal,
 * which is what `do_not_bill` means for a scheduled change.
 */
function dodoProrationMode(input: {
  effectiveAt: "immediately" | "next_billing_date";
  prorationMode: "prorated_immediately" | "do_not_bill";
}): "prorated_immediately" | "do_not_bill" | "full_immediately" {
  return input.effectiveAt === "next_billing_date"
    ? "full_immediately"
    : input.prorationMode;
}

export function createDodoBillingProvider(
  options: DodoBillingProviderOptions,
): DodoBillingProvider {
  return new DodoBillingProvider(options);
}

export class DodoBillingProvider implements BillingProviderAdapter {
  readonly provider = "dodo";
  readonly capabilities: ProviderCapabilities = {
    planChanges: true,
    intervalChanges: true,
    portalPlanChanges: false,
    portalIntervalChanges: false,
    proratedPlanChanges: true,
    planChangeDiscounts: true,
    mutationRecovery: {
      createCustomer: "idempotency_key",
      createCheckout: "idempotency_key",
      planChange: "idempotency_key",
      cancellation: "idempotency_key",
    },
  };

  private readonly client: DodoPayments;
  private readonly webhookSecrets: DodoBillingProviderOptions["webhookSecrets"];
  private readonly brandId: string | undefined;
  private readonly clock: Clock;

  constructor(options: DodoBillingProviderOptions) {
    if (!options.apiKey?.trim()) {
      throw new BillingProviderError("misconfigured", "api_key_missing");
    }
    if (options.environment !== "test_mode" && options.environment !== "live_mode") {
      throw new BillingProviderError("misconfigured", "environment_invalid");
    }
    if (
      !Array.isArray(options.webhookSecrets) ||
      options.webhookSecrets.length === 0 ||
      (options.requestTimeoutMs !== undefined &&
        (!Number.isSafeInteger(options.requestTimeoutMs) ||
          options.requestTimeoutMs < 100 ||
          options.requestTimeoutMs > 120_000))
    ) {
      throw new BillingProviderError("misconfigured", "provider_options_invalid");
    }
    if (
      options.brandId !== undefined &&
      (typeof options.brandId !== "string" ||
        options.brandId.length === 0 ||
        options.brandId.length > 256 ||
        /\s/.test(options.brandId))
    ) {
      throw new BillingProviderError("misconfigured", "brand_id_invalid");
    }
    const now = options.clock.now();
    if (
      options.webhookSecrets.some(
        (row) =>
          !row ||
          typeof row.version !== "string" ||
          row.version.length === 0 ||
          row.version.length > 128 ||
          typeof row.secret !== "string" ||
          row.secret.length === 0 ||
          row.secret.length > 1024,
      )
    ) {
      throw new BillingProviderError("misconfigured", "webhook_secrets_invalid");
    }
    const versions = new Set(options.webhookSecrets.map((row) => row.version));
    if (versions.size !== options.webhookSecrets.length) {
      throw new BillingProviderError(
        "misconfigured",
        "webhook_secret_versions_duplicate",
      );
    }
    const current = options.webhookSecrets.find(
      (row) =>
        row.secret &&
        row.version &&
        (!row.expiresAt || row.expiresAt.getTime() > now.getTime()),
    );
    if (!current?.secret) {
      throw new BillingProviderError("misconfigured", "webhook_secret_missing");
    }
    this.clock = options.clock;
    this.webhookSecrets = options.webhookSecrets;
    this.brandId = options.brandId;
    this.client = new DodoPayments({
      bearerToken: options.apiKey,
      environment: options.environment,
      timeout: options.requestTimeoutMs ?? 10_000,
      maxRetries: 0,
      webhookKey: current.secret,
    });
  }

  async createCustomer(input: CreateCustomerInput): Promise<BillingCustomer> {
    try {
      const customer = await this.client.customers.create(
        { email: input.email, name: input.name || input.email },
        { idempotencyKey: input.idempotencyKey },
      );
      return {
        provider: this.provider,
        providerCustomerId: customer.customer_id,
      };
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async createCheckout(input: CreateCheckoutInput): Promise<Checkout> {
    // Dodo checkout sessions take no expiry, so input.expiresAt is not sent.
    try {
      const response = await this.client.checkoutSessions.create(
        {
          product_cart: [{ product_id: input.productId, quantity: 1 }],
          customer: { customer_id: input.customerId },
          billing_currency: input.currency as never,
          return_url: input.returnUrl,
          cancel_url: input.cancelUrl,
          metadata: {
            checkoutAttemptId: input.attemptId,
            catalogKey: input.catalogKey,
          },
          subscription_data:
            input.trialDays > 0 ? { trial_period_days: input.trialDays } : undefined,
        },
        { idempotencyKey: input.idempotencyKey },
      );
      if (!response.checkout_url) {
        throw new BillingProviderError("invalid", "provider_checkout_url_missing");
      }
      return {
        provider: this.provider,
        providerCheckoutSessionId: response.session_id,
        checkoutUrl: response.checkout_url,
      };
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async createPortalSession(input: {
    customerId: string;
    returnUrl: string;
  }): Promise<PortalSession> {
    try {
      const response = await this.client.customers.customerPortal.create(
        input.customerId,
        { return_url: input.returnUrl, send_email: false },
      );
      return { provider: this.provider, portalUrl: response.link };
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async changeSubscriptionPlan(
    input: SubscriptionPlanChangeInput,
  ): Promise<SubscriptionPlanChangeResult> {
    try {
      const response = await this.client.subscriptions.changePlan(
        input.providerSubscriptionId,
        {
          product_id: input.targetProviderProductId,
          quantity: 1,
          effective_at: input.effectiveAt,
          proration_billing_mode: dodoProrationMode(input),
          on_payment_failure: "prevent_change",
          ...discountCodesParam(input.discountCodes),
        },
        { idempotencyKey: input.idempotencyKey },
      );
      return {
        provider: this.provider,
        providerPaymentId: response.payment_id ?? null,
        paymentUrl: response.payment_link ?? null,
      };
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async previewSubscriptionPlanChange(
    input: SubscriptionPlanChangePreviewInput,
  ): Promise<SubscriptionPlanChangeQuote> {
    try {
      const current = (await this.withReadRetry(() =>
        this.client.subscriptions.retrieve(input.providerSubscriptionId),
      )) as unknown as Record<string, unknown>;
      const preview = await this.client.subscriptions.previewChangePlan(
        input.providerSubscriptionId,
        {
          product_id: input.targetProviderProductId,
          quantity: 1,
          effective_at: input.effectiveAt,
          proration_billing_mode: dodoProrationMode(input),
          on_payment_failure: "prevent_change",
          ...discountCodesParam(input.discountCodes),
        },
      );
      const summary = preview.immediate_charge?.summary;
      const newPlan = preview.new_plan as unknown as Record<string, unknown>;
      const chargedAtChange = Number(summary?.total_amount ?? 0);
      if (!Number.isSafeInteger(chargedAtChange) || chargedAtChange < 0) {
        throw new BillingProviderError("invalid", "provider_quote_invalid");
      }
      // For a scheduled change Dodo prices the charge made at the renewal
      // the change waits for, and new_plan.next_billing_date is the renewal
      // after that. Nothing is due today; the new plan starts at the current
      // renewal.
      const scheduled = input.effectiveAt === "next_billing_date";
      const amountDueNowMinor = scheduled ? 0 : chargedAtChange;
      const tax = scheduled ? 0 : summary?.tax;
      const recurring = newPlan?.recurring_pre_tax_amount;
      return {
        provider: this.provider,
        currency: String(summary?.currency ?? newPlan?.currency ?? "").toUpperCase(),
        amountDueNowMinor,
        taxDueNowMinor: typeof tax === "number" && Number.isFinite(tax) ? tax : null,
        recurringAmountMinor:
          typeof recurring === "number" && Number.isFinite(recurring)
            ? recurring
            : null,
        nextBillingAt: dateOrNull(
          scheduled ? current?.next_billing_date : newPlan?.next_billing_date,
        ),
        currentDiscounts: normalizeDodoDiscounts(current?.discounts),
        newDiscounts: await this.previewedDiscounts(current, newPlan),
      };
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  /**
   * The discount the subscription keeps after a previewed change. Dodo's
   * preview echoes the subscription's current `discounts` in
   * `new_plan.discounts` even when the change drops them, so only
   * `new_plan.discount_id` says what applies: null means no discount.
   */
  private async previewedDiscounts(
    current: Record<string, unknown> | undefined,
    newPlan: Record<string, unknown> | undefined,
  ): Promise<SubscriptionDiscount[]> {
    const discountId = newPlan?.discount_id;
    if (typeof discountId !== "string" || discountId.length === 0) return [];
    const cycles = newPlan?.discount_cycles_remaining;
    const withCycles = (rows: SubscriptionDiscount[]) =>
      rows.map((row) => ({
        ...row,
        cyclesRemaining: typeof cycles === "number" ? cycles : row.cyclesRemaining,
      }));
    const known = (Array.isArray(current?.discounts) ? current.discounts : []).filter(
      (row) => (row as Record<string, unknown>)?.discount_id === discountId,
    );
    if (known.length > 0) return withCycles(normalizeDodoDiscounts(known));
    const discount = await this.withReadRetry(() =>
      this.client.discounts.retrieve(discountId),
    );
    return withCycles(normalizeDodoDiscounts([discount]));
  }

  async retrievePlanChangePayment(paymentId: string): Promise<PlanChangePaymentStatus> {
    try {
      const payment = await this.withReadRetry(() =>
        this.client.payments.retrieve(paymentId),
      );
      return mapDodoPaymentStatus(String(payment.status ?? ""));
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async cancelScheduledPlanChange(subscriptionId: string): Promise<void> {
    try {
      await this.client.subscriptions.cancelChangePlan(subscriptionId);
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  private async withReadRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        const mapped = providerError(error);
        if (mapped.code !== "unavailable" && mapped.code !== "rate_limited") {
          throw mapped;
        }
        await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
      }
    }
    throw providerError(lastError);
  }

  async retrieveProduct(id: string): Promise<BillingProductSnapshot> {
    try {
      const product = (await this.withReadRetry(() =>
        this.client.products.retrieve(id),
      )) as unknown as Record<string, unknown>;
      const price = product.price as Record<string, unknown> | undefined;
      if (price?.type !== "recurring_price") {
        throw new BillingProviderError("invalid", "provider_product_not_recurring");
      }
      const interval = String(
        price.payment_frequency_interval ?? price.subscription_period_interval,
      ).toLowerCase();
      if (interval !== "month" && interval !== "year") {
        throw new BillingProviderError("invalid", "provider_product_interval_invalid");
      }
      const amountMinor = Number(price.price);
      if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
        throw new BillingProviderError("invalid", "provider_product_amount_invalid");
      }
      return {
        provider: this.provider,
        providerProductId: String(product.product_id),
        currency: String(price.currency).toUpperCase(),
        amountMinor,
        interval,
      };
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async retrieveSubscription(id: string): Promise<SubscriptionSnapshot> {
    try {
      const subscription = (await this.withReadRetry(() =>
        this.client.subscriptions.retrieve(id),
      )) as unknown as Record<string, unknown>;
      const observedAt = this.clock.now();
      const providerOccurredAt = dateOrNull(
        subscription.updated_at ?? subscription.created_at,
      );
      return normalizeDodoSubscription(
        subscription,
        "subscription.updated",
        observedAt,
        providerOccurredAt,
      );
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async retrieveCheckoutSession(
    checkoutSessionId: string,
  ): Promise<CheckoutSessionSnapshot> {
    try {
      const session = await this.withReadRetry(() =>
        this.client.checkoutSessions.retrieve(checkoutSessionId),
      );
      let subscriptionId: string | null = null;
      if (session.payment_id) {
        const payment = await this.withReadRetry(() =>
          this.client.payments.retrieve(session.payment_id!),
        );
        const id = payment.subscription_id;
        subscriptionId = typeof id === "string" && id.length > 0 ? id : null;
      }
      return {
        provider: this.provider,
        providerCheckoutSessionId: session.id,
        paymentId: session.payment_id ?? null,
        subscriptionId,
      };
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async cancelSubscription(id: string, idempotencyKey: string): Promise<void> {
    try {
      await this.client.subscriptions.update(
        id,
        {
          cancel_at_next_billing_date: true,
          cancel_reason: "cancelled_by_customer",
        },
        { idempotencyKey },
      );
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async resumeSubscription(id: string, idempotencyKey: string): Promise<void> {
    try {
      await this.client.subscriptions.update(
        id,
        { cancel_at_next_billing_date: false },
        { idempotencyKey },
      );
    } catch (error) {
      if (error instanceof BillingProviderError) throw error;
      throw providerError(error);
    }
  }

  async parseWebhook(input: RawWebhookRequest): Promise<VerifiedWebhookEnvelope> {
    const eventId = input.headers["webhook-id"] ?? input.headers["Webhook-Id"];
    if (!eventId || eventId.length > 256 || /\s/.test(eventId)) {
      throw new Error("webhook_id_invalid");
    }
    const now = this.clock.now();
    const timestampHeader =
      input.headers["webhook-timestamp"] ?? input.headers["Webhook-Timestamp"];
    const timestamp = Number(timestampHeader);
    if (
      !timestampHeader ||
      !Number.isFinite(timestamp) ||
      Math.abs(now.getTime() / 1000 - timestamp) > 5 * 60
    ) {
      throw new Error("webhook_timestamp_stale");
    }
    let event: Record<string, unknown> | undefined;
    let verifiedVersion: string | undefined;
    for (const candidate of this.webhookSecrets) {
      if (candidate.expiresAt && candidate.expiresAt.getTime() <= now.getTime()) {
        continue;
      }
      try {
        event = this.client.webhooks.unwrap(input.body, {
          headers: input.headers,
          key: candidate.secret,
        }) as unknown as Record<string, unknown>;
        verifiedVersion = candidate.version;
        break;
      } catch {
        // try next rotation key
      }
    }
    if (!event || !verifiedVersion) {
      throw new Error("webhook_signature_invalid");
    }
    const occurredAt = dateOrNull(event.timestamp);
    if (!occurredAt) throw new Error("webhook_timestamp_missing");
    const data = (event.data ?? {}) as Record<string, unknown>;
    const eventBrandId =
      typeof data.brand_id === "string" && data.brand_id.length > 0
        ? data.brand_id
        : undefined;
    const foreign =
      this.brandId !== undefined &&
      eventBrandId !== undefined &&
      eventBrandId !== this.brandId;
    const isSubscription = String(event.type).startsWith("subscription.");
    // A failed or cancelled payment of a subscription (such as a plan
    // change's) is routed to that subscription, so the worker re-reads it and
    // settles a plan change waiting on the payment. Other payment events
    // stay ignored.
    const isFailedSubscriptionPayment =
      (event.type === "payment.failed" || event.type === "payment.cancelled") &&
      typeof data.subscription_id === "string" &&
      data.subscription_id.length > 0;
    const subscriptionId = isSubscription
      ? String(data.subscription_id ?? data.id ?? "") || null
      : isFailedSubscriptionPayment
        ? String(data.subscription_id)
        : null;
    const metadata = data.metadata as
      | { checkoutAttemptId?: string; catalogKey?: string }
      | undefined;
    const boundedMetadata = (value: unknown): string | undefined =>
      typeof value === "string" &&
      value.length > 0 &&
      value.length <= 128 &&
      !/\s/.test(value)
        ? value
        : undefined;
    return {
      provider: this.provider,
      providerEventId: eventId,
      eventType: String(event.type),
      occurredAt,
      subscriptionId,
      verifiedKeyVersion: verifiedVersion,
      correlationMetadata: {
        checkoutAttemptId: boundedMetadata(metadata?.checkoutAttemptId),
        catalogKey: boundedMetadata(metadata?.catalogKey),
      },
      ...(foreign ? { foreign: true } : {}),
    };
  }
}

export {
  mapDodoHttpError,
  mapDodoStatus,
  normalizeDodoSubscription,
} from "./normalize.js";
