"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function SetupForm({ adminEmail }: { adminEmail: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password, confirmPassword }),
    });
    setBusy(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Setup failed");
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="mx-auto mt-16 w-full max-w-sm space-y-4 rounded-lg border border-neutral-200 p-6 dark:border-neutral-800">
      <h1 className="text-xl font-semibold">Finance Dashboard</h1>
      <p className="text-sm text-neutral-500 dark:text-neutral-400">
        First-run setup: choose the admin password for <span className="font-medium">{adminEmail}</span>. You will
        sign in with that email and this password.
      </p>
      <label className="block">
        <span className="text-sm">New password</span>
        <input type="password" required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900" />
      </label>
      <label className="block">
        <span className="text-sm">Confirm password</span>
        <input type="password" required autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900" />
      </label>
      <p className="text-xs text-neutral-500 dark:text-neutral-400">At least 12 characters. Save it in your password manager.</p>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <button type="submit" disabled={busy} className="w-full rounded-md bg-neutral-900 px-3 py-2 text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">
        {busy ? "Setting up..." : "Set password and sign in"}
      </button>
    </form>
  );
}
