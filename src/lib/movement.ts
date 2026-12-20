// Per-account movement summary for a period: gross credits and debits
// from the recorded transactions, and the net balance change from the
// statement balances. The two agree when the transaction data is
// complete; when statement balances move by more (or less) than the
// recorded transactions explain, the difference is a statement gap
// (e.g. credits missing from a bank export, or a missing statement).

export interface MovementInput {
  kind: string;
  startBalanceCents: number | null;
  endBalanceCents: number | null;
  creditsCents: number;
  debitsCents: number;
}

export interface MovementSummary {
  /** Balance movement over the period (end − start); null when a bound is unknown. */
  netChangeCents: number | null;
  /** Balance movement explained by the recorded transactions. */
  explainedCents: number;
  /** netChange − explained; 0 when the data reconciles, null when net is unknown. */
  gapCents: number | null;
  /** Whether the net change is favourable (null when unknown or zero). */
  favourable: boolean | null;
}

export function summariseMovement(input: MovementInput): MovementSummary {
  const netChangeCents =
    input.startBalanceCents === null || input.endBalanceCents === null
      ? null
      : input.endBalanceCents - input.startBalanceCents;
  // Card balances are owed-positive: debits raise the balance.
  const explainedCents =
    input.kind === "credit-card"
      ? input.debitsCents - input.creditsCents
      : input.creditsCents - input.debitsCents;
  const gapCents = netChangeCents === null ? null : netChangeCents - explainedCents;
  const favourable =
    netChangeCents === null || netChangeCents === 0
      ? null
      : input.kind === "credit-card"
        ? netChangeCents < 0
        : netChangeCents > 0;
  return { netChangeCents, explainedCents, gapCents, favourable };
}
