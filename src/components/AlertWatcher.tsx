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
      className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl border-[1.5px] border-foreground bg-white p-4 shadow-[0_10px_40px_rgba(0,0,0,0.18)] settle"
    >
      <span className="h-3 w-3 shrink-0 rounded-full bg-accent" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted">{title}</p>
        <p className="truncate font-semibold">{toast}</p>
      </div>
      <button className="btn btn-soft btn-sm" onClick={() => setToast(null)} aria-label="close">✕</button>
    </div>
  );
}
