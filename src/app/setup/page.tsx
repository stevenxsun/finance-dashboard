import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import DbError from "@/components/DbError";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";
import { getSetupEligibility } from "@/lib/credentials";
import { isDatabaseConfigured } from "@/lib/db/client";
import SetupForm from "./SetupForm";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  if (!isDatabaseConfigured()) {
    return <DbError message="DATABASE_URL is not set." />;
  }
  const { eligible, dbError } = await getSetupEligibility();
  if (dbError) {
    return (
      <DbError message="Could not read admin credentials. Apply the latest migration (admin_credentials table), then reload." />
    );
  }
  if (!eligible) {
    // A password already exists: setup is closed.
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const session = token ? await verifySessionToken(token) : null;
    redirect(session ? "/" : "/login");
  }
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail || !process.env.AUTH_SECRET) {
    return (
      <div className="mx-auto mt-16 w-full max-w-sm rounded-lg border border-amber-300 bg-amber-50 p-6 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
        <p className="font-semibold">Setup is not configured yet</p>
        <p className="mt-1">
          Set <code>ADMIN_EMAIL</code> and <code>AUTH_SECRET</code> environment variables, redeploy, then reload
          this page. See README.md.
        </p>
      </div>
    );
  }
  return <SetupForm adminEmail={adminEmail} />;
}
