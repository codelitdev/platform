import { describe, expect, it } from "bun:test";
import { createOperations } from "../operations/index.js";
import { entity, grant, payer } from "./fixtures.js";
import { createWorkflowHarness } from "./workflow-harness.js";

/** A workspace on a paid `pro_month` subscription, ready for plan changes. */
async function paidPro(name: string) {
  const harness = createWorkflowHarness();
  const { billing, fake, authorization, now } = harness;
  const workspace = entity(`ws_${name}`);
  const actor = payer(`acct_${name}`);
  const checkoutGrant = grant("checkout", workspace.id, actor.id, now);
  authorization.issue(checkoutGrant);
  const checkout = await billing.startCheckout({
    grant: checkoutGrant,
    entity: workspace,
    payer: actor,
    offerKey: "pro_month",
    catalogRevision: 1,
    returnUrl: "https://app.test/billing",
  });
  const paid = await fake.simulatePayment(checkout.attempt.providerCheckoutSessionId!);
  await billing.projectSnapshot(paid, {
    checkoutAttemptId: checkout.attempt.attemptId,
  });
  let grants = 0;
  const changeGrant = () => {
    const issued = {
      ...grant("plan_change", workspace.id, actor.id, now),
      grantId: `grant_${name}_${grants++}`,
    };
    authorization.issue(issued);
    return issued;
  };
  const toBusiness = {
    entity: workspace,
    payer: actor,
    offerKey: "business_month",
    catalogRevision: 1,
    effectiveAt: "immediately" as const,
    prorationMode: "prorated_immediately" as const,
  };
  return {
    ...harness,
    workspace,
    actor,
    subscriptionId: paid.providerSubscriptionId,
    changeGrant,
    toBusiness,
  };
}

describe("plan change preview", () => {
  it("prices an upgrade without changing anything", async () => {
    const { billing, store, fake, toBusiness } = await paidPro("preview");
    const quote = await billing.previewPlanChange(toBusiness);
    expect(quote).toMatchObject({
      provider: "fake",
      currency: "USD",
      amountDueNowMinor: 19900 - 4900,
      recurringAmountMinor: 19900,
      currentDiscounts: [],
      newDiscounts: [],
    });
    expect(store.planChanges).toHaveLength(0);
    expect(fake.planChangeCalls).toHaveLength(0);
    expect(store.subscriptions[0].offerKey).toBe("pro_month");
  });

  it("shows a discount that won't carry over to the new plan", async () => {
    const { billing, fake, subscriptionId, toBusiness } = await paidPro("comp_lost");
    fake.seedDiscount("COMP100", { amount: 10_000, restrictedTo: ["pdt_pro_month"] });
    fake.setSubscriptionDiscounts(subscriptionId, ["COMP100"]);
    const quote = await billing.previewPlanChange(toBusiness);
    expect(quote.currentDiscounts.map((row) => row.code)).toEqual(["COMP100"]);
    expect(quote.newDiscounts).toEqual([]);
    // Pro cost nothing, so the whole Business price is due.
    expect(quote.amountDueNowMinor).toBe(19900);
  });

  it("applies a discount code to the quote", async () => {
    const { billing, fake, subscriptionId, toBusiness } = await paidPro("comp_kept");
    fake.seedDiscount("COMP100", { amount: 10_000 });
    fake.setSubscriptionDiscounts(subscriptionId, ["COMP100"]);
    const quote = await billing.previewPlanChange({
      ...toBusiness,
      discountCodes: [" COMP100 ", "COMP100"],
    });
    expect(quote.amountDueNowMinor).toBe(0);
    expect(quote.recurringAmountMinor).toBe(0);
    expect(quote.newDiscounts).toEqual([
      { code: "COMP100", type: "percentage", amount: 10_000, cyclesRemaining: null },
    ]);
  });

  it("refuses unknown and malformed discount codes", async () => {
    const { billing, toBusiness } = await paidPro("bad_code");
    for (const discountCodes of [
      ["NOPE"],
      ["has space"],
      [""],
      Array.from({ length: 21 }, (_, index) => `CODE${index}`),
    ]) {
      await expect(
        billing.previewPlanChange({ ...toBusiness, discountCodes }),
      ).rejects.toMatchObject({ code: "discount_invalid" });
    }
  });

  it("refuses codes when the provider can't take them", async () => {
    const { billing, fake, toBusiness } = await paidPro("no_discounts");
    fake.capabilities.planChangeDiscounts = false;
    await expect(
      billing.previewPlanChange({ ...toBusiness, discountCodes: ["COMP100"] }),
    ).rejects.toMatchObject({ code: "plan_change_not_supported" });
    await expect(billing.previewPlanChange(toBusiness)).resolves.toMatchObject({
      amountDueNowMinor: 15000,
    });
  });

  it("refuses a preview for another payer", async () => {
    const { billing, toBusiness } = await paidPro("preview_payer");
    await expect(
      billing.previewPlanChange({ ...toBusiness, payer: payer("acct_someone_else") }),
    ).rejects.toMatchObject({ code: "payer_mismatch" });
  });
});

describe("plan change with a quote and discounts", () => {
  it("refuses to start when the amount due changed since the preview", async () => {
    const { billing, store, fake, changeGrant, toBusiness } = await paidPro("quote");
    const error = await billing
      .startPlanChange({
        ...toBusiness,
        grant: changeGrant(),
        expectedAmountDueMinor: 100,
      })
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: "plan_change_quote_changed",
      details: { quote: { amountDueNowMinor: 15000 } },
    });
    expect(store.planChanges).toHaveLength(0);
    expect(fake.planChangeCalls).toHaveLength(0);
  });

  it("makes the change with the previewed amount and discount codes", async () => {
    const { billing, store, fake, subscriptionId, changeGrant, toBusiness } =
      await paidPro("quoted_change");
    fake.seedDiscount("COMP100", { amount: 10_000 });
    const request = { ...toBusiness, discountCodes: ["COMP100"] };
    const quote = await billing.previewPlanChange(request);
    const change = await billing.startPlanChange({
      ...request,
      grant: changeGrant(),
      expectedAmountDueMinor: quote.amountDueNowMinor,
    });
    expect(change.discountCodes).toEqual(["COMP100"]);
    expect(fake.planChangeCalls.at(-1)?.discountCodes).toEqual(["COMP100"]);
    expect(fake.subscriptionDiscountCodes(subscriptionId)).toEqual(["COMP100"]);
    expect(store.subscriptions[0].offerKey).toBe("business_month");
    expect(store.planChanges[0].status).toBe("succeeded");
  });

  it("sends no codes when none are given, so the provider's carry-over applies", async () => {
    const { billing, fake, changeGrant, toBusiness } = await paidPro("no_codes");
    await billing.startPlanChange({ ...toBusiness, grant: changeGrant() });
    expect(fake.planChangeCalls.at(-1)?.discountCodes).toBeNull();
  });

  it("fails the attempt at once when the provider rejects the request", async () => {
    const { billing, store, changeGrant, toBusiness } = await paidPro("rejected");
    await expect(
      billing.startPlanChange({
        ...toBusiness,
        grant: changeGrant(),
        discountCodes: ["USED_UP"],
      }),
    ).rejects.toMatchObject({ code: "discount_invalid" });
    expect(store.planChanges[0]).toMatchObject({
      status: "failed",
      lastError: "provider_invalid",
    });
    expect(store.jobs).toHaveLength(0);
    // Nothing blocks a new attempt.
    await expect(
      billing.startPlanChange({ ...toBusiness, grant: changeGrant() }),
    ).resolves.toMatchObject({ targetOfferKey: "business_month" });
  });
});

describe("plan change payments", () => {
  it("fails the change when its payment fails, and allows a new one", async () => {
    const { billing, store, fake, audit, changeGrant, toBusiness } =
      await paidPro("payment_failed");
    fake.controls.planChangePayment = "pending";
    const change = await billing.startPlanChange({
      ...toBusiness,
      grant: changeGrant(),
    });
    expect(change.status).toBe("pending");
    expect(store.subscriptions[0].offerKey).toBe("pro_month");

    // Still processing: reconciliation leaves it pending.
    await billing.runReconciliationBatch({ workerId: "recon-1" });
    expect(store.planChanges[0].status).toBe("pending");

    fake.settlePlanChangePayment(change.providerPaymentId!, "failed");
    await billing.runReconciliationBatch({ workerId: "recon-2" });
    expect(store.planChanges[0]).toMatchObject({
      status: "failed",
      lastError: "payment_failed",
    });
    expect(store.subscriptions[0].offerKey).toBe("pro_month");
    expect(
      audit.records.some((row) => row.effectId === `plan_change:${change.id}:failed`),
    ).toBe(true);

    fake.controls.planChangePayment = "succeeded";
    await expect(
      billing.startPlanChange({ ...toBusiness, grant: changeGrant() }),
    ).resolves.toMatchObject({ targetOfferKey: "business_month" });
  });

  it("completes the change when its payment succeeds", async () => {
    const { billing, store, fake, changeGrant, toBusiness } =
      await paidPro("payment_succeeded");
    fake.controls.planChangePayment = "pending";
    const change = await billing.startPlanChange({
      ...toBusiness,
      grant: changeGrant(),
    });
    fake.settlePlanChangePayment(change.providerPaymentId!, "succeeded");
    await expect(
      billing.settlePlanChange(change.billableEntityId),
    ).resolves.toMatchObject({
      paymentStatus: "succeeded",
      attempt: { status: "succeeded" },
    });
    expect(store.subscriptions[0].offerKey).toBe("business_month");
  });

  it("settles a failed payment as soon as a subscription webhook arrives", async () => {
    const { billing, store, fake, subscriptionId, changeGrant, toBusiness } =
      await paidPro("payment_webhook");
    fake.controls.planChangePayment = "pending";
    const change = await billing.startPlanChange({
      ...toBusiness,
      grant: changeGrant(),
    });
    fake.settlePlanChangePayment(change.providerPaymentId!, "failed");
    await billing.ingestWebhook({
      provider: "fake",
      raw: fake.signWebhook(
        JSON.stringify({
          type: "payment.failed",
          data: { subscription_id: subscriptionId },
        }),
      ),
    });
    await billing.runWebhookInboxBatch({ workerId: "wh-1" });
    expect(store.webhooks[0].status).toBe("processed");
    expect(store.planChanges[0].status).toBe("failed");
  });
});

describe("cancelling a plan change", () => {
  it("cancels a scheduled change with the provider", async () => {
    const { billing, store, fake, subscriptionId, changeGrant, toBusiness } =
      await paidPro("cancel_scheduled");
    const change = await billing.startPlanChange({
      ...toBusiness,
      grant: changeGrant(),
      effectiveAt: "next_billing_date",
      prorationMode: "do_not_bill",
    });
    expect(change.status).toBe("pending");
    expect(fake.scheduledPlanChange(subscriptionId)).toBe("pdt_business_month");
    const cancelled = await billing.cancelPlanChange({
      grant: changeGrant(),
      entity: toBusiness.entity,
      payer: toBusiness.payer,
    });
    expect(cancelled).toMatchObject({
      status: "failed",
      lastError: "plan_change_cancelled",
    });
    expect(fake.scheduledPlanChange(subscriptionId)).toBeNull();
    expect(store.subscriptions[0].offerKey).toBe("pro_month");
  });

  it("won't cancel an immediate change while its payment is in progress", async () => {
    const { billing, fake, changeGrant, toBusiness } = await paidPro("cancel_paying");
    fake.controls.planChangePayment = "pending";
    const change = await billing.startPlanChange({
      ...toBusiness,
      grant: changeGrant(),
    });
    const cancel = () =>
      billing.cancelPlanChange({
        grant: changeGrant(),
        entity: toBusiness.entity,
        payer: toBusiness.payer,
      });
    await expect(cancel()).rejects.toMatchObject({
      code: "plan_change_payment_in_progress",
    });
    fake.settlePlanChangePayment(change.providerPaymentId!, "failed");
    await expect(cancel()).resolves.toMatchObject({
      status: "failed",
      lastError: "payment_failed",
    });
    await expect(cancel()).rejects.toMatchObject({
      code: "plan_change_not_cancellable",
    });
  });
});

describe("operator plan change settlement", () => {
  it("settles a stuck change from its payment and audits the request", async () => {
    const { billing, store, fake, audit, clock, workspace, changeGrant, toBusiness } =
      await paidPro("ops_settle");
    const ops = createOperations({ billing, clock, requestedRevision: 1 });
    const context = { actorId: "ops_1", reason: "stuck plan change" };
    await expect(ops.settlePlanChange(context, workspace.id)).resolves.toEqual({
      attempt: null,
      paymentStatus: null,
    });
    fake.controls.planChangePayment = "pending";
    const change = await billing.startPlanChange({
      ...toBusiness,
      grant: changeGrant(),
    });
    await expect(ops.settlePlanChange(context, workspace.id)).resolves.toMatchObject({
      paymentStatus: "pending",
      attempt: { status: "pending" },
    });
    fake.settlePlanChangePayment(change.providerPaymentId!, "failed");
    await expect(ops.settlePlanChange(context, workspace.id)).resolves.toMatchObject({
      paymentStatus: "failed",
      attempt: { status: "failed" },
    });
    expect(store.planChanges[0].status).toBe("failed");
    expect(
      audit.records.filter((row) =>
        row.effectId.startsWith(`operator:settle-plan-change:${change.id}`),
      ),
    ).toHaveLength(2);
    await expect(
      ops.settlePlanChange({ actorId: "", reason: "" }, workspace.id),
    ).rejects.toThrow();
  });
});
