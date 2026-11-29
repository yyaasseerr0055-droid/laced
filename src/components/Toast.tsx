"use client";

import { useEffect, useState } from "react";
import { IconCheck, IconWarn } from "./Icons";

/** Shows a short message when the address has ?ok=code or ?err=code, then tidies the address. */
export default function Toast({ messages }: { messages: Record<string, string> }) {
  const [shown, setShown] = useState<{ text: string; kind: "ok" | "error" } | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const ok = url.searchParams.get("ok");
    const err = url.searchParams.get("err");
    const code = ok ?? err;
    if (!code) return;
    const text = messages[code] ?? (err ? err : code);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShown({ text, kind: err ? "error" : "ok" });
    url.searchParams.delete("ok");
    url.searchParams.delete("err");
    window.history.replaceState(null, "", url.pathname + (url.search ? url.search : "") + url.hash);
    const id = setTimeout(() => setShown(null), 4500);
    return () => clearTimeout(id);
  }, [messages]);

  if (!shown) return null;
  return (
    <div role="status" aria-live="polite" className="toast" data-kind={shown.kind}>
      {shown.kind === "ok" ? <IconCheck /> : <IconWarn />}
      <span className="flex-1 font-medium">{shown.text}</span>
    </div>
  );
}
