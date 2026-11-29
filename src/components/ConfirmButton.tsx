"use client";

import { useRef, useState, type ReactNode } from "react";
import Modal from "./Modal";

/** A button that asks "are you sure?" before submitting its surrounding form. */
export default function ConfirmButton({
  children, title, message, confirmLabel, cancelLabel, className = "btn btn-outline btn-sm", danger,
}: {
  children: ReactNode; title: string; message: string; confirmLabel: string; cancelLabel: string; className?: string; danger?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{children}</button>
      <Modal open={open} onClose={() => setOpen(false)} title={title} closeLabel={cancelLabel}>
        <p className="text-muted">{message}</p>
        <div className="mt-5 flex gap-3">
          <button
            ref={btn}
            type="button"
            className={`btn flex-1 ${danger ? "btn-danger" : "btn-primary"}`}
            onClick={() => {
              setOpen(false);
              btn.current?.closest("form")?.requestSubmit();
            }}
          >
            {confirmLabel}
          </button>
          <button type="button" className="btn btn-soft flex-1" onClick={() => setOpen(false)}>{cancelLabel}</button>
        </div>
      </Modal>
    </>
  );
}
