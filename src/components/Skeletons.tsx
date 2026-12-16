/**
 * Lightweight loading skeletons shown by the route loading.tsx files.
 * They mirror each tab's layout so a tab switch or filter change gives
 * immediate visual feedback while the server renders the real data.
 * The tab shell and filter bar live in the layout, above these, and stay
 * visible and interactive during loading.
 */

function Block({ className = "" }: { className?: string }) {
  return <div className={`rounded-md bg-neutral-200/70 dark:bg-neutral-800 ${className}`} />;
}

function Panel({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-neutral-200 p-4 dark:border-neutral-800 ${className}`}>
      {children}
    </section>
  );
}

function TableRows({ rows, cols }: { rows: number; cols: number }) {
  return (
    <div className="space-y-2">
      <div className="flex gap-3">
        {Array.from({ length: cols }, (_, i) => (
          <Block key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex gap-3 border-t border-neutral-100 pt-2 dark:border-neutral-800">
          {Array.from({ length: cols }, (_, i) => (
            <Block key={i} className="h-3.5 flex-1" />
          ))}
        </div>
      ))}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-pulse space-y-6">
      <span className="sr-only">Loading…</span>
      {children}
    </div>
  );
}

export function OverviewSkeleton() {
  return (
    <Shell>
      <Block className="h-8 w-40" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
            <Block className="h-3 w-20" />
            <Block className="mt-2 h-6 w-24" />
            <Block className="mt-2 h-3 w-28" />
          </div>
        ))}
      </div>
      <Panel>
        <Block className="mb-3 h-4 w-48" />
        <Block className="h-64 w-full" />
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel>
          <Block className="mb-3 h-4 w-36" />
          <Block className="h-48 w-full" />
          <div className="mt-3 space-y-2">
            {Array.from({ length: 5 }, (_, i) => (
              <Block key={i} className="h-3.5 w-full" />
            ))}
          </div>
        </Panel>
        <Panel>
          <Block className="mb-3 h-4 w-36" />
          <div className="space-y-4">
            {Array.from({ length: 2 }, (_, i) => (
              <div key={i} className="flex justify-between">
                <Block className="h-4 w-32" />
                <Block className="h-4 w-20" />
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </Shell>
  );
}

export function TrendsSkeleton() {
  return (
    <Shell>
      <Block className="h-8 w-72" />
      <Panel>
        <div className="mb-3 flex items-center justify-between">
          <Block className="h-4 w-32" />
          <Block className="h-8 w-52" />
        </div>
        <Block className="h-64 w-full" />
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel>
          <Block className="mb-3 h-4 w-36" />
          <TableRows rows={10} cols={4} />
        </Panel>
        <Panel>
          <Block className="mb-3 h-4 w-48" />
          <TableRows rows={10} cols={3} />
        </Panel>
      </div>
    </Shell>
  );
}

export function TransactionsSkeleton() {
  return (
    <Shell>
      <div className="flex items-center gap-3">
        <Block className="h-8 w-44" />
        <Block className="h-4 w-28" />
        <div className="ml-auto flex gap-2">
          <Block className="h-8 w-28" />
          <Block className="h-8 w-24" />
        </div>
      </div>
      <div className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
        <div className="flex flex-wrap gap-3">
          <Block className="h-9 w-48" />
          <Block className="h-9 w-44" />
          <Block className="h-9 w-36" />
          <Block className="h-9 w-20" />
        </div>
      </div>
      <div className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
        <TableRows rows={12} cols={5} />
      </div>
      <Block className="h-4 w-40" />
    </Shell>
  );
}

export function AccountsSkeleton() {
  return (
    <Shell>
      <Block className="h-8 w-36" />
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 2 }, (_, i) => (
          <Panel key={i}>
            <Block className="h-4 w-40" />
            <Block className="mt-2 h-3 w-56" />
            <Block className="mt-3 h-6 w-28" />
            <Block className="mt-2 h-3 w-32" />
          </Panel>
        ))}
      </div>
      <Panel>
        <Block className="mb-3 h-4 w-72" />
        <TableRows rows={8} cols={6} />
      </Panel>
      <Panel>
        <Block className="mb-3 h-4 w-52" />
        <div className="mb-3 flex gap-2">
          <Block className="h-6 w-28 rounded-full" />
          <Block className="h-6 w-28 rounded-full" />
        </div>
        <TableRows rows={10} cols={5} />
      </Panel>
    </Shell>
  );
}

export function SettingsSkeleton() {
  return (
    <Shell>
      <Block className="h-8 w-32" />
      <Panel>
        <Block className="mb-3 h-4 w-36" />
        <div className="space-y-2">
          <Block className="h-3.5 w-3/4" />
          <Block className="h-3.5 w-1/2" />
          <Block className="h-3.5 w-1/2" />
        </div>
      </Panel>
      <Panel>
        <Block className="mb-3 h-4 w-40" />
        <TableRows rows={6} cols={3} />
      </Panel>
    </Shell>
  );
}

export function ReviewSkeleton() {
  return (
    <Shell>
      <div className="flex items-center gap-3">
        <Block className="h-8 w-56" />
        <Block className="h-4 w-48" />
        <Block className="ml-auto h-8 w-28" />
      </div>
      <Panel>
        <Block className="h-4 w-72" />
        <Block className="mt-3 h-2 w-full" />
        <div className="mt-3 flex gap-2">
          <Block className="h-5 w-32 rounded-full" />
          <Block className="h-5 w-32 rounded-full" />
          <Block className="h-5 w-32 rounded-full" />
        </div>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <Panel>
          <Block className="mb-3 h-4 w-32" />
          <TableRows rows={8} cols={2} />
        </Panel>
        <Panel>
          <Block className="h-6 w-64" />
          <Block className="mt-2 h-3.5 w-48" />
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Block className="h-12 w-full" />
            <Block className="h-12 w-full" />
            <Block className="h-12 w-full" />
          </div>
          <Block className="mt-4 h-9 w-full" />
          <div className="mt-4">
            <TableRows rows={6} cols={4} />
          </div>
        </Panel>
      </div>
    </Shell>
  );
}

export function ImportSkeleton() {
  return (
    <Shell>
      <div>
        <Block className="h-8 w-64" />
        <Block className="mt-2 h-3.5 w-2/3" />
      </div>
      <Panel>
        <Block className="h-24 w-full" />
        <div className="mt-3 flex gap-2">
          <Block className="h-9 w-32" />
          <Block className="h-9 w-24" />
        </div>
      </Panel>
      <Panel>
        <Block className="mb-3 h-4 w-36" />
        <TableRows rows={4} cols={6} />
      </Panel>
    </Shell>
  );
}
