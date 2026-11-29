"use client";

import { useRef } from "react";

export default function PinForm({
  action, label, button,
}: { action: (fd: FormData) => void | Promise<void>; label: string; button: string }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={action} className="space-y-4">
      <label className="block">
        <span className="sr-only">{label}</span>
        <input
          name="pin"
          type="password"
          inputMode="numeric"
          pattern="[0-9]{4}"
          maxLength={4}
          autoFocus
          autoComplete="off"
          dir="ltr"
          placeholder="••••"
          className="input !min-h-20 text-center !text-4xl font-extrabold tracking-[0.6em] placeholder:tracking-[0.4em]"
          onChange={(e) => {
            e.currentTarget.value = e.currentTarget.value.replace(/\D/g, "").slice(0, 4);
            if (e.currentTarget.value.length === 4) form.current?.requestSubmit();
          }}
        />
      </label>
      <button type="submit" className="btn btn-ink btn-block !min-h-14 text-lg">{button}</button>
    </form>
  );
}
