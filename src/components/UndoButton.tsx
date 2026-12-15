"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function UndoButton() {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function undo() {
    setBusy(true);
    const res = await fetch("/api/edits/undo", { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Undo failed");
      return;
    }
    setMessage(body.changed > 0 ? `Undid last edit (${body.changed} transaction(s))` : "Nothing to undo");
    router.refresh();
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button onClick={undo} disabled={busy} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700">
        Undo last edit
      </button>
      {message && <span className="text-xs text-neutral-500">{message}</span>}
    </span>
  );
}
