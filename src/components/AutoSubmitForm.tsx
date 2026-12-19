"use client";

import type { FormEvent, ReactNode } from "react";

/**
 * GET filter form that applies select/checkbox changes immediately
 * (no hunting for the submit button); text inputs still apply on
 * Enter or via the form's Apply button.
 */
export default function AutoSubmitForm({
  action,
  className,
  children,
}: {
  action: string;
  className?: string;
  children: ReactNode;
}) {
  function onChange(e: FormEvent<HTMLFormElement>) {
    const target = e.target as HTMLElement;
    if (target.tagName === "SELECT" || (target as HTMLInputElement).type === "checkbox") {
      e.currentTarget.requestSubmit();
    }
  }
  return (
    <form method="get" action={action} className={className} onChange={onChange}>
      {children}
    </form>
  );
}
