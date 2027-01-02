import { describe, expect, it } from "bun:test";
import { recurringAmountMinor } from "./recurring-amount.js";

const list = { amountMinor: 29_000, currency: "USD" };
const flat = { type: "flat" as const, amount: 14_600, cyclesRemaining: null };

describe("recurringAmountMinor", () => {
  it("is the list price without discounts", () => {
    expect(
      recurringAmountMinor(
        { amountMinor: 29_000, currency: "usd", discounts: [] },
        list,
      ),
    ).toBe(29_000);
  });

  it("applies discounts when the provider reports the list price", () => {
    const price = (
      discounts: Array<
        | typeof flat
        | { type: "percentage"; amount: number; cyclesRemaining: number | null }
      >,
    ) =>
      recurringAmountMinor({ amountMinor: 29_000, currency: "USD", discounts }, list);
    expect(price([flat])).toBe(14_400);
    expect(price([{ type: "percentage", amount: 10_000, cyclesRemaining: null }])).toBe(
      0,
    );
    expect(
      price([{ type: "percentage", amount: 1_000, cyclesRemaining: 2 }, flat]),
    ).toBe(11_500);
    expect(price([{ type: "percentage", amount: 1_000, cyclesRemaining: 0 }])).toBe(
      29_000,
    );
    expect(price([{ ...flat, amount: 50_000 }])).toBe(0);
  });

  it("doesn't discount twice when the provider already did", () => {
    expect(
      recurringAmountMinor(
        { amountMinor: 14_400, currency: "USD", discounts: [flat] },
        list,
      ),
    ).toBe(14_400);
    expect(
      recurringAmountMinor(
        { amountMinor: 0, currency: "USD", discounts: [flat] },
        list,
      ),
    ).toBe(0);
  });

  it("is unknown without a usable amount or in another currency", () => {
    expect(recurringAmountMinor(undefined, list)).toBeNull();
    expect(recurringAmountMinor(null, list)).toBeNull();
    expect(
      recurringAmountMinor(
        { amountMinor: Number.NaN, currency: "USD", discounts: [] },
        list,
      ),
    ).toBeNull();
    expect(
      recurringAmountMinor(
        { amountMinor: 14_400, currency: "EUR", discounts: [] },
        list,
      ),
    ).toBeNull();
  });
});
