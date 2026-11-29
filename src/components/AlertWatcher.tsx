"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Latest = { id: number; order_number: number; courier: string; status: string } | null;

export default function AlertWatcher({
  initialUnread,
  statusLabels,
  title,
  verb,
}: {
  initialUnread: number;
  statusLabels: Record<string, string>;
  title: string;
  verb: string;
}) {
  const router = useRouter();
  const last = useRef(initialUnread);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    async function tick() {
      try {
        const res = await fetch("/api/admin/alerts", { cache: "no-store" });
        if (!res.ok) return;
        const data: { unread: number; latest: Latest } = await res.json();
        if (stop) return;
        document.querySelectorAll<HTMLElement>("[data-alert-badge]").forEach((el) => (el.textContent = String(data.unread)));
        if (data.unread > last.current && data.latest) {
          setToast(`#${data.latest.order_number} · ${data.latest.courier} ${verb} ${statusLabels[data.latest.status] ?? data.latest.status}`);
          router.refresh();
          setTimeout(() => setToast(null), 8000);
        }
        last.current = data.unread;
      } catch {
        /* offline: try again next time */
      }
    }
    const id = setInterval(tick, 15000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [router, statusLabels, verb]);

  if (!toast) return null;
  return (
    <div
      role="status"
      className="card settle fixed inset-x-4 top-[calc(1rem+var(--safe-top))] z-50 mx-auto flex max-w-md items-center gap-3 !shadow-[var(--shadow-lg)] p-4"
    >
      <span className="h-3 w-3 shrink-0 rounded-full bg-accent" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted">{title}</p>
        <p className="truncate font-semibold">{toast}</p>
      </div>
      <button className="icon-btn !h-8 !w-8" onClick={() => setToast(null)} aria-label="close">✕</button>
    </div>
  );
}
