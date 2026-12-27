import { describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { frozenClock } from "../../core/clock.js";
import { BillingProviderError } from "../../core/errors.js";
import { createDodoBillingProvider } from "./index.js";
import { mapDodoPaymentStatus, normalizeDodoDiscounts } from "./normalize.js";

// standardwebhooks checks the signature timestamp against the real time.
const clock = frozenClock(new Date());
const secretBytes = Buffer.from("dodo-plan-change-test-key-000001");
const webhookSecret = `whsec_${secretBytes.toString("base64")}`;

function provider() {
  return createDodoBillingProvider({
    apiKey: "test-api-key",
    environment: "test_mode",
    webhookSecrets: [{ version: "v1", secret: webhookSecret }],
    clock,
  });
}

/** Replaces the SDK client with stubs, recording what each call was sent. */
function stubClient(
  adapter: ReturnType<typeof provider>,
  stubs: Record<string, Record<string, (...args: unknown[]) => unknown>>,
) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const client: Record<string, Record<string, unknown>> = {};
  for (const [resource, methods] of Object.entries(stubs)) {
    client[resource] = {};
    for (const [method, fn] of Object.entries(methods)) {
      client[resource][method] = async (...args: unknown[]) => {
        calls.push({ method: `${resource}.${method}`, args });
        return fn(...args);
      };
    }
  }
  (adapter as unknown as { client: unknown }).client = client;
  return calls;
}

const comp = {
  amount: 10_000,
  business_id: "bus_1",
  code: "COMP100",
  created_at: "2026-01-01T00:00:00Z",
  discount_id: "dsc_1",
  metadata: {},
  position: 0,
  preserve_on_plan_change: false,
  restricted_to: ["pdt_pro"],
  times_used: 1,
  type: "percentage",
  cycles_remaining: null,
};

describe("dodo plan change preview", () => {
  it("maps Dodo's preview onto a provider-neutral quote", async () => {
    const adapter = provider();
    const calls = stubClient(adapter, {
      subscriptions: {
        retrieve: () => ({ subscription_id: "sub_1", discounts: [comp] }),
        previewChangePlan: () => ({
          immediate_charge: {
            effective_at: "2026-12-27T00:00:00Z",
            line_items: [],
            summary: {
              currency: "USD",
              customer_credits: 0,
              settlement_amount: 11682,
              settlement_currency: "USD",
              total_amount: 11682,
              tax: 0,
            },
          },
          new_plan: {
            currency: "USD",
            recurring_pre_tax_amount: 14900,
            next_billing_date: "2027-01-27T00:00:00Z",
            // Dodo echoes the current discounts here even when the change
            // drops them; discount_id is what applies after the change.
            discounts: [comp],
            discount_id: null,
          },
        }),
      },
    });
    const quote = await adapter.previewSubscriptionPlanChange({
      providerSubscriptionId: "sub_1",
      targetProviderProductId: "pdt_business",
      effectiveAt: "immediately",
      prorationMode: "prorated_immediately",
    });
    expect(quote).toEqual({
      provider: "dodo",
      currency: "USD",
      amountDueNowMinor: 11682,
      taxDueNowMinor: 0,
      recurringAmountMinor: 14900,
      nextBillingAt: new Date("2027-01-27T00:00:00Z"),
      currentDiscounts: [
        { code: "COMP100", type: "percentage", amount: 10_000, cyclesRemaining: null },
      ],
      newDiscounts: [],
    });
    const preview = calls.find(
      (call) => call.method === "subscriptions.previewChangePlan",
    );
    expect(preview?.args[1]).toEqual({
      product_id: "pdt_business",
      quantity: 1,
      effective_at: "immediately",
      proration_billing_mode: "prorated_immediately",
      on_payment_failure: "prevent_change",
    });
  });

  it("reads the discount that applies after the change from new_plan.discount_id", async () => {
    const freeBiz = {
      ...comp,
      code: "FREEBIZ",
      discount_id: "dsc_2",
      restricted_to: ["pdt_business"],
    };
    const preview = (discountId: string | null, cycles: number | null = null) => ({
      immediate_charge: {
        effective_at: "2026-12-27T00:00:00Z",
        line_items: [],
        summary: { currency: "USD", total_amount: 0, tax: 0 },
      },
      new_plan: {
        currency: "USD",
        recurring_pre_tax_amount: 0,
        next_billing_date: "2027-01-27T00:00:00Z",
        discounts: [comp],
        discount_id: discountId,
        discount_cycles_remaining: cycles,
      },
    });
    const input = {
      providerSubscriptionId: "sub_1",
      targetProviderProductId: "pdt_business",
      effectiveAt: "immediately" as const,
      prorationMode: "prorated_immediately" as const,
    };

    // A new code: Dodo names only its id, so the adapter looks it up.
    const applied = provider();
    const appliedCalls = stubClient(applied, {
      subscriptions: {
        retrieve: () => ({ subscription_id: "sub_1", discounts: [comp] }),
        previewChangePlan: () => preview("dsc_2"),
      },
      discounts: { retrieve: () => freeBiz },
    });
    const withCode = await applied.previewSubscriptionPlanChange({
      ...input,
      discountCodes: ["FREEBIZ"],
    });
    expect(withCode.newDiscounts).toEqual([
      { code: "FREEBIZ", type: "percentage", amount: 10_000, cyclesRemaining: null },
    ]);
    expect(
      appliedCalls.find((call) => call.method === "discounts.retrieve")?.args[0],
    ).toBe("dsc_2");

    // A kept discount comes from the subscription, with the new cycle count.
    const kept = provider();
    const keptCalls = stubClient(kept, {
      subscriptions: {
        retrieve: () => ({ subscription_id: "sub_1", discounts: [comp] }),
        previewChangePlan: () => preview("dsc_1", 3),
      },
    });
    const keptQuote = await kept.previewSubscriptionPlanChange(input);
    expect(keptQuote.newDiscounts).toEqual([
      { code: "COMP100", type: "percentage", amount: 10_000, cyclesRemaining: 3 },
    ]);
    expect(keptCalls.some((call) => call.method === "discounts.retrieve")).toBe(false);
  });

  it("sends full_immediately for scheduled changes, the only mode Dodo accepts", async () => {
    const adapter = provider();
    const calls = stubClient(adapter, {
      subscriptions: {
        changePlan: () => ({ payment_id: null, payment_link: null }),
        retrieve: () => ({
          subscription_id: "sub_1",
          discounts: [],
          next_billing_date: "2027-01-27T00:00:00Z",
        }),
        previewChangePlan: () => ({
          immediate_charge: {
            summary: { currency: "USD", total_amount: 2900, tax: 0 },
          },
          new_plan: {
            currency: "USD",
            recurring_pre_tax_amount: 2900,
            next_billing_date: "2027-02-27T00:00:00Z",
            discount_id: null,
          },
        }),
      },
    });
    const scheduled = {
      providerSubscriptionId: "sub_1",
      targetProviderProductId: "pdt_pro",
      effectiveAt: "next_billing_date" as const,
      prorationMode: "do_not_bill" as const,
    };
    const quote = await adapter.previewSubscriptionPlanChange(scheduled);
    // Nothing is due today, and the new plan starts at the current renewal.
    expect(quote.amountDueNowMinor).toBe(0);
    expect(quote.taxDueNowMinor).toBe(0);
    expect(quote.nextBillingAt).toEqual(new Date("2027-01-27T00:00:00Z"));
    await adapter.changeSubscriptionPlan({ ...scheduled, idempotencyKey: "key_1" });
    await adapter.changeSubscriptionPlan({
      ...scheduled,
      effectiveAt: "immediately",
      prorationMode: "prorated_immediately",
      idempotencyKey: "key_2",
    });
    const modes = calls
      .filter((call) => call.method !== "subscriptions.retrieve")
      .map(
        (call) =>
          (call.args[1] as { proration_billing_mode: string }).proration_billing_mode,
      );
    expect(modes).toEqual([
      "full_immediately",
      "full_immediately",
      "prorated_immediately",
    ]);
  });

  it("sends discount codes only when they are given", async () => {
    const adapter = provider();
    const calls = stubClient(adapter, {
      subscriptions: {
        changePlan: () => ({ payment_id: "pay_1", payment_link: null }),
      },
    });
    const base = {
      providerSubscriptionId: "sub_1",
      targetProviderProductId: "pdt_business",
      effectiveAt: "immediately" as const,
      prorationMode: "prorated_immediately" as const,
      idempotencyKey: "key_1",
    };
    await adapter.changeSubscriptionPlan(base);
    await adapter.changeSubscriptionPlan({ ...base, discountCodes: null });
    await adapter.changeSubscriptionPlan({ ...base, discountCodes: ["COMP100"] });
    await adapter.changeSubscriptionPlan({ ...base, discountCodes: [] });
    const bodies = calls.map((call) => call.args[1] as Record<string, unknown>);
    expect("discount_codes" in bodies[0]!).toBe(false);
    expect("discount_codes" in bodies[1]!).toBe(false);
    expect(bodies[2]?.discount_codes).toEqual(["COMP100"]);
    expect(bodies[3]?.discount_codes).toEqual([]);
  });

  it("maps a rejected preview to an invalid provider error", async () => {
    const adapter = provider();
    stubClient(adapter, {
      subscriptions: {
        retrieve: () => ({ subscription_id: "sub_1" }),
        previewChangePlan: () => {
          throw Object.assign(new Error("discount not found"), { status: 422 });
        },
      },
    });
    const error = await adapter
      .previewSubscriptionPlanChange({
        providerSubscriptionId: "sub_1",
        targetProviderProductId: "pdt_business",
        effectiveAt: "immediately",
        prorationMode: "prorated_immediately",
        discountCodes: ["NOPE"],
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BillingProviderError);
    expect(error).toMatchObject({ code: "invalid" });
  });

  it("reads a plan change payment's status", async () => {
    const adapter = provider();
    let status = "processing";
    stubClient(adapter, { payments: { retrieve: () => ({ status }) } });
    expect(await adapter.retrievePlanChangePayment("pay_1")).toBe("pending");
    status = "failed";
    expect(await adapter.retrievePlanChangePayment("pay_1")).toBe("failed");
    status = "succeeded";
    expect(await adapter.retrievePlanChangePayment("pay_1")).toBe("succeeded");
  });

  it("cancels a scheduled change", async () => {
    const adapter = provider();
    const calls = stubClient(adapter, {
      subscriptions: { cancelChangePlan: () => undefined },
    });
    await adapter.cancelScheduledPlanChange("sub_1");
    expect(calls).toEqual([
      { method: "subscriptions.cancelChangePlan", args: ["sub_1"] },
    ]);
  });
});

describe("dodo payment mapping", () => {
  it("treats only succeeded, failed and cancelled as final", () => {
    expect(mapDodoPaymentStatus("succeeded")).toBe("succeeded");
    expect(mapDodoPaymentStatus("failed")).toBe("failed");
    expect(mapDodoPaymentStatus("cancelled")).toBe("failed");
    for (const status of [
      "processing",
      "requires_customer_action",
      "requires_payment_method",
      "",
    ]) {
      expect(mapDodoPaymentStatus(status)).toBe("pending");
    }
  });

  it("keeps only well-formed discounts", () => {
    expect(
      normalizeDodoDiscounts([
        comp,
        { ...comp, code: "FLAT5", type: "flat", amount: 500, cycles_remaining: 2 },
        { amount: 1 },
        null,
      ]),
    ).toEqual([
      { code: "COMP100", type: "percentage", amount: 10_000, cyclesRemaining: null },
      { code: "FLAT5", type: "flat", amount: 500, cyclesRemaining: 2 },
    ]);
    expect(normalizeDodoDiscounts(undefined)).toEqual([]);
  });
});

describe("dodo payment webhooks", () => {
  function signed(type: string, data: Record<string, unknown>, eventId: string) {
    const body = JSON.stringify({ type, timestamp: clock.now().toISOString(), data });
    const timestamp = String(Math.floor(clock.now().getTime() / 1000));
    const signature = createHmac("sha256", secretBytes)
      .update(`${eventId}.${timestamp}.${body}`)
      .digest("base64");
    return {
      body,
      headers: {
        "webhook-id": eventId,
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${signature}`,
      },
    };
  }

  it("routes a failed subscription payment to its subscription", async () => {
    const adapter = provider();
    for (const [index, type] of ["payment.failed", "payment.cancelled"].entries()) {
      const envelope = await adapter.parseWebhook(
        signed(type, { payment_id: "pay_1", subscription_id: "sub_1" }, `evt_${index}`),
      );
      expect(envelope.subscriptionId).toBe("sub_1");
    }
  });

  it("leaves other payment events unrouted", async () => {
    const adapter = provider();
    const succeeded = await adapter.parseWebhook(
      signed(
        "payment.succeeded",
        { payment_id: "pay_1", subscription_id: "sub_1" },
        "evt_ok",
      ),
    );
    expect(succeeded.subscriptionId).toBeNull();
    const oneOff = await adapter.parseWebhook(
      signed("payment.failed", { payment_id: "pay_2" }, "evt_one_off"),
    );
    expect(oneOff.subscriptionId).toBeNull();
  });
});
