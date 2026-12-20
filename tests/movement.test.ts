import { describe, expect, it } from "vitest";
import { summariseMovement } from "../src/lib/movement";

describe("summariseMovement", () => {
  it("transaction account: credits minus debits explains the balance change", () => {
    const m = summariseMovement({
      kind: "transaction",
      startBalanceCents: 20434102,
      endBalanceCents: 27594262,
      creditsCents: 38801108,
      debitsCents: 31640948,
    });
    expect(m.netChangeCents).toBe(7160160);
    expect(m.explainedCents).toBe(7160160);
    expect(m.gapCents).toBe(0);
    expect(m.favourable).toBe(true);
  });

  it("credit card: debits minus credits explains the owed change; a rise is unfavourable", () => {
    const m = summariseMovement({
      kind: "credit-card",
      startBalanceCents: 166510,
      endBalanceCents: 979740,
      creditsCents: 8873551,
      debitsCents: 9686781,
    });
    expect(m.netChangeCents).toBe(813230);
    expect(m.explainedCents).toBe(813230);
    expect(m.gapCents).toBe(0);
    expect(m.favourable).toBe(false);
  });

  it("surfaces a positive statement gap when balances rose more than transactions explain", () => {
    // Hopkin Offset all time: seven credits missing from the ANZ export.
    const m = summariseMovement({
      kind: "transaction",
      startBalanceCents: 326345,
      endBalanceCents: 23626674,
      creditsCents: 880615319,
      debitsCents: 857982189,
    });
    expect(m.netChangeCents).toBe(23300329);
    expect(m.explainedCents).toBe(22633130);
    expect(m.gapCents).toBe(667199);
  });

  it("surfaces a negative statement gap for a missing statement", () => {
    // Woolworths all time: missing Oct 2016 statement (net −$62.28).
    const m = summariseMovement({
      kind: "credit-card",
      startBalanceCents: 0,
      endBalanceCents: 210424,
      creditsCents: 18967829,
      debitsCents: 19184481,
    });
    expect(m.gapCents).toBe(-6228);
  });

  it("unknown bounds give a null net and gap but still explain activity", () => {
    const m = summariseMovement({
      kind: "transaction",
      startBalanceCents: null,
      endBalanceCents: 1000,
      creditsCents: 500,
      debitsCents: 200,
    });
    expect(m.netChangeCents).toBeNull();
    expect(m.gapCents).toBeNull();
    expect(m.explainedCents).toBe(300);
    expect(m.favourable).toBeNull();
  });

  it("zero net change is neither favourable nor unfavourable", () => {
    const m = summariseMovement({
      kind: "credit-card",
      startBalanceCents: 0,
      endBalanceCents: 0,
      creditsCents: 3727782,
      debitsCents: 3727782,
    });
    expect(m.netChangeCents).toBe(0);
    expect(m.favourable).toBeNull();
  });
});
