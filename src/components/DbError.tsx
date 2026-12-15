export default function DbError({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <p className="font-semibold">Database not ready</p>
      <p className="mt-1">{message}</p>
      <p className="mt-2">
        Steps: set <code>DATABASE_URL</code> to your Neon connection string, run <code>npm run db:migrate</code>,
        then <code>npm run seed</code>. Full guide in README.md.
      </p>
    </div>
  );
}
