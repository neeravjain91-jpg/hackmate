export default function Loading() {
  return (
    <div
      className="max-w-6xl mx-auto px-4 py-12 space-y-6 animate-pulse"
      aria-busy="true"
      aria-label="Loading content"
    >
      <div className="space-y-3 max-w-xl">
        <div className="h-8 w-56 rounded-lg bg-slate-200/60 dark:bg-slate-800/80" />
        <div className="h-4 w-full rounded bg-slate-200/50 dark:bg-slate-800/60" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-44 rounded-xl border border-slate-200/60 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/60 p-5 space-y-3"
          >
            <div className="h-5 w-2/3 rounded bg-slate-200/70 dark:bg-slate-800" />
            <div className="h-4 w-full rounded bg-slate-200/50 dark:bg-slate-800/60" />
            <div className="h-4 w-4/5 rounded bg-slate-200/50 dark:bg-slate-800/60" />
          </div>
        ))}
      </div>
    </div>
  );
}
