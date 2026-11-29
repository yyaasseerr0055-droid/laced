import type { ReactNode } from "react";

export default function Empty({ icon, title, hint, action }: { icon: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="card empty settle">
      <div className="empty-icon">{icon}</div>
      <p className="text-lg font-bold">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-sm text-muted">{hint}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 5, h = "h-16" }: { rows?: number; h?: string }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-live="polite">
      {Array.from({ length: rows }).map((_, i) => (<div key={i} className={`skeleton ${h}`} />))}
    </div>
  );
}
