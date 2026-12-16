import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSetupEligibility } from "@/lib/credentials";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  // No password set yet (DB configured): send first-run users to setup.
  const { eligible } = await getSetupEligibility();
  if (eligible) redirect("/setup");
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
