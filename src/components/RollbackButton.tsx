"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function RollbackButton({ batchId }: { batchId: string }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function rollback() {
    if (!window.confirm("Roll back this import? Transactions from this batch with no category edits will be deleted.")) return;
    setBusy(true);
    const res = await fetch("/api/import/rollback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ batchId }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Rollback failed");
      return;
    }
    setMessage(`Deleted ${body.deleted}; kept ${body.keptWithEdits} with edits`);
    router.refresh();
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button onClick={rollback} disabled={busy} className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700">
        Roll back
      </button>
      {message && <span className="text-xs text-neutral-500 dark:text-neutral-400">{message}</span>}
    </span>
  );
}
