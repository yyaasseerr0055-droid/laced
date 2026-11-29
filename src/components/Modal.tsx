"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { IconX } from "./Icons";

export default function Modal({
  open, onClose, title, children, closeLabel = "Close",
}: { open: boolean; onClose: () => void; title: string; children: ReactNode; closeLabel?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="modal"
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <h2 className="text-lg font-bold">{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label={closeLabel}><IconX /></button>
      </div>
      <div className="p-5">{open ? children : null}</div>
    </dialog>
  );
}
