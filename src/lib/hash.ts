import { createHash } from "node:crypto";

export function normalizeDescription(description: string): string {
  return description.toUpperCase().replace(/\s+/g, " ").trim();
}

export interface SourceHashInput {
  accountSlug: string;
  date: string; // YYYY-MM-DD
  amountCents: number;
  isDebit: boolean;
  description: string;
  balanceCents: number | null;
  occurrenceIndex: number;
}

/**
 * sha256(accountSlug | date | amountCents | isDebit | normalizedDescription |
 *        balanceCents-or-empty | occurrenceIndex)
 * Deterministic and idempotent across re-seeds/re-imports.
 */
export function sourceHash(input: SourceHashInput): string {
  const parts = [
    input.accountSlug,
    input.date,
    String(input.amountCents),
    input.isDebit ? "1" : "0",
    normalizeDescription(input.description),
    input.balanceCents === null || input.balanceCents === undefined ? "" : String(input.balanceCents),
    String(input.occurrenceIndex),
  ];
  return createHash("sha256").update(parts.join("|")).digest("hex");
}

function occurrenceKey(input: Omit<SourceHashInput, "occurrenceIndex">): string {
  return [
    input.accountSlug,
    input.date,
    String(input.amountCents),
    input.isDebit ? "1" : "0",
    normalizeDescription(input.description),
    input.balanceCents === null || input.balanceCents === undefined ? "" : String(input.balanceCents),
  ].join("|");
}

/**
 * Assign source hashes to rows in file order, counting identical keys
 * within the same source file.
 */
export function assignSourceHashes<T extends Omit<SourceHashInput, "occurrenceIndex">>(
  rows: T[],
): (T & { sourceHash: string; occurrenceIndex: number })[] {
  const counts = new Map<string, number>();
  return rows.map((row) => {
    const key = occurrenceKey(row);
    const occurrenceIndex = counts.get(key) ?? 0;
    counts.set(key, occurrenceIndex + 1);
    return { ...row, occurrenceIndex, sourceHash: sourceHash({ ...row, occurrenceIndex }) };
  });
}

export function fileSha256(buffer: Buffer | Uint8Array): string {
  return createHash("sha256").update(buffer).digest("hex");
}
