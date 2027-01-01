import { describe, expect, it } from "bun:test";
import { frozenClock } from "../../core/clock.js";
import {
  dodoTrialEnd,
  mapDodoHttpError,
  mapDodoStatus,
  normalizeDodoSubscription,
} from "./normalize.js";

const clock = frozenClock(new Date("2026-06-01T00:00:00.000Z"));

describe("dodo status mapping", () => {
  it("maps provider names onto canonical statuses", () => {
    expect(mapDodoStatus("active", "subscription.updated")).toBe("active");
    expect(mapDodoStatus("on_hold", "subscription.updated")).toBe("past_due");
    expect(mapDodoStatus("paused", "subscription.updated")).toBe("past_due");
    expect(mapDodoStatus("cancelled", "subscription.updated")).toBe("cancelled");
    expect(mapDodoStatus("expired", "subscription.updated")).toBe("expired");
    expect(mapDodoStatus("pending", "subscription.updated")).toBe("pending");
    expect(mapDodoStatus("weird", "subscription.on_hold")).toBe("past_due");
  });

  it("reads a trial from trial_period_days and created_at, as Dodo sends it", () => {
    // Shape of a Dodo test-mode subscription started with trial_period_days: 14.
    const data = {
      status: "active",
      created_at: "2026-05-25T00:00:00.000Z",
      trial_period_days: 14,
      previous_billing_date: "2026-05-25T00:00:00.000Z",
      next_billing_date: "2026-06-08T00:00:00.000Z",
      customer: { customer_id: "cus_1" },
      subscription_id: "sub_1",
      product_id: "pdt_1",
    };
    const during = normalizeDodoSubscription(
      data,
      "subscription.active",
      clock.now(),
      null,
    );
    expect(during.status).toBe("trialing");
    expect(during.trialEndsAt?.toISOString()).toBe("2026-06-08T00:00:00.000Z");
    // After the trial, the same subscription is a paid one.
    const after = normalizeDodoSubscription(
      {
        ...data,
        previous_billing_date: "2026-06-08T00:00:00.000Z",
        next_billing_date: "2026-07-08T00:00:00.000Z",
      },
      "subscription.renewed",
      new Date("2026-06-09T00:00:00.000Z"),
      null,
    );
    expect(after.status).toBe("active");
    // No trial days, no trial.
    expect(dodoTrialEnd({ ...data, trial_period_days: 0 })).toBeNull();
    expect(
      dodoTrialEnd({
        trial_end: "2026-07-01T00:00:00.000Z",
        trial_period_days: 14,
        created_at: data.created_at,
      })?.toISOString(),
    ).toBe("2026-07-01T00:00:00.000Z");
  });

  it("reads the recurring price and its discounts", () => {
    const data = {
      status: "active",
      customer: { customer_id: "cus_1" },
      subscription_id: "sub_1",
      product_id: "pdt_1",
      currency: "USD",
      recurring_pre_tax_amount: 29_000,
      discounts: [
        { code: "CLASSIC", type: "flat", amount: 14_600, cycles_remaining: null },
      ],
    };
    const price = (row: Record<string, unknown>) =>
      normalizeDodoSubscription(row, "subscription.active", clock.now(), null)
        .recurringPrice;
    expect(price(data)).toEqual({
      amountMinor: 29_000,
      currency: "USD",
      discounts: [{ type: "flat", amount: 14_600, cyclesRemaining: null }],
    });
    expect(price({ ...data, recurring_pre_tax_amount: undefined })).toBeNull();
  });

  it("promotes active+open trial to trialing", () => {
    const snapshot = normalizeDodoSubscription(
      {
        status: "active",
        trial_ends_at: "2026-07-01T00:00:00.000Z",
        customer_id: "cus_1",
        subscription_id: "sub_1",
        product_id: "pdt_1",
        metadata: {
          checkoutAttemptId: "bca_1",
          catalogKey: "pro_month",
        },
      },
      "subscription.updated",
      clock.now(),
      new Date("2026-05-01T00:00:00.000Z"),
    );
    expect(snapshot.status).toBe("trialing");
    expect(snapshot.metadata.checkoutAttemptId).toBe("bca_1");
    expect(JSON.stringify(snapshot)).not.toMatch(/sendlit/);
    expect(snapshot.providerOccurredAt?.toISOString()).toBe("2026-05-01T00:00:00.000Z");
    expect(snapshot.observedAt.toISOString()).toBe("2026-06-01T00:00:00.000Z");
  });

  it("maps HTTP statuses to stable provider error codes", () => {
    expect(mapDodoHttpError(401)).toBe("unauthorized");
    expect(mapDodoHttpError(409)).toBe("conflict");
    expect(mapDodoHttpError(429)).toBe("rate_limited");
    expect(mapDodoHttpError(400)).toBe("invalid");
    expect(mapDodoHttpError(500)).toBe("unavailable");
    expect(mapDodoHttpError(0)).toBe("unavailable");
  });
});
