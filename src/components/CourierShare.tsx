"use client";

import { useActionState, useState } from "react";
import type { CourierResult } from "@/app/admin/couriers/actions";
import { waHref } from "@/lib/format";
import ConfirmButton from "./ConfirmButton";

type Labels = {
  ready: string; sendNow: string; link: string; pin: string; copy: string; copied: string; whatsapp: string;
  waMsgAr: string; waMsgEn: string; pinChanged: string; linkChanged: string;
};

function Copy({ value, labels }: { value: string; labels: Labels }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-outline btn-sm"
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* ignore */ }
      }}
    >
      {done ? labels.copied : labels.copy}
    </button>
  );
}

export function ShareCard({ r, labels }: { r: CourierResult; labels: Labels }) {
  if (!r.ok || !r.link || !r.pin) return null;
  const msg = (r.lang === "en" ? labels.waMsgEn : labels.waMsgAr).replace("{name}", r.name ?? "");
  const full = `${msg}\n${r.link}\nPIN: ${r.pin}`;
  return (
    <div className="card settle space-y-4 !border-accent/40 p-5" role="status">
      <div>
        <p className="text-lg font-bold">{labels.ready} · {r.name}</p>
        <p className="text-sm text-muted">
          {r.note === "pin" ? labels.pinChanged : r.note === "link" ? labels.linkChanged : labels.sendNow}
        </p>
      </div>
      <div className="space-y-3">
        <div>
          <span className="label">{labels.link}</span>
          <div className="flex items-center gap-2">
            <input readOnly dir="ltr" value={r.link} className="input !min-h-11 text-sm" onFocus={(e) => e.currentTarget.select()} />
            <Copy value={r.link} labels={labels} />
          </div>
        </div>
        <div>
          <span className="label">{labels.pin}</span>
          <div className="flex items-center gap-3">
            <span className="num rounded-xl px-5 py-3 text-3xl font-bold tracking-[0.3em] text-white" style={{ background: "var(--ink)" }}>{r.pin}</span>
            <Copy value={r.pin} labels={labels} />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        {r.phone ? (
          <a className="btn btn-primary btn-sm" target="_blank" rel="noopener" href={waHref(r.phone, full)}>
            {labels.whatsapp}
          </a>
        ) : (
          <a className="btn btn-primary btn-sm" target="_blank" rel="noopener" href={`https://wa.me/?text=${encodeURIComponent(full)}`}>
            {labels.whatsapp}
          </a>
        )}
        <Copy value={full} labels={labels} />
      </div>
    </div>
  );
}

export function CourierCreateForm({
  action, labels, fields,
}: {
  action: (p: CourierResult, fd: FormData) => Promise<CourierResult>;
  labels: Labels;
  fields: { name: string; phone: string; language: string; ar: string; en: string; create: string; error: string };
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <div className="space-y-4">
      <form action={formAction} className="card card-pad grid gap-4 !p-5 sm:grid-cols-[1fr_1fr_10rem_auto] sm:items-end">
        <label className="block">
          <span className="label">{fields.name}</span>
          <input name="name" required className="input" autoComplete="off" />
        </label>
        <label className="block">
          <span className="label">{fields.phone}</span>
          <input name="phone" inputMode="tel" dir="ltr" className="input" placeholder="01XXXXXXXXX" />
        </label>
        <label className="block">
          <span className="label">{fields.language}</span>
          <select name="language" className="input" defaultValue="ar">
            <option value="ar">{fields.ar}</option>
            <option value="en">{fields.en}</option>
          </select>
        </label>
        <button className="btn btn-primary" disabled={pending} type="submit">{fields.create}</button>
      </form>
      {state.error && <p role="alert" className="alert alert-bad">{fields.error}</p>}
      <ShareCard r={state} labels={labels} />
    </div>
  );
}

export function CourierRowActions({
  resetAction, linkAction, toggle, active, labels, texts,
}: {
  resetAction: (p: CourierResult, fd: FormData) => Promise<CourierResult>;
  linkAction: (p: CourierResult, fd: FormData) => Promise<CourierResult>;
  toggle: () => Promise<void>;
  active: boolean;
  labels: Labels;
  texts: {
    newPin: string; newLink: string; off: string; on: string; cancel: string; confirm: string;
    confirmPinTitle: string; confirmPinBody: string; confirmLinkTitle: string; confirmLinkBody: string; confirmOffTitle: string; confirmOffBody: string;
  };
}) {
  const [pinState, pinForm, pinPending] = useActionState(resetAction, {});
  const [linkState, linkForm, linkPending] = useActionState(linkAction, {});
  const shown = linkState.ok ? linkState : pinState;
  const c = { confirmLabel: texts.confirm, cancelLabel: texts.cancel };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <form action={pinForm}><ConfirmButton {...c} title={texts.confirmPinTitle} message={texts.confirmPinBody} className="btn btn-soft btn-sm">{pinPending ? "…" : texts.newPin}</ConfirmButton></form>
        <form action={linkForm}><ConfirmButton {...c} title={texts.confirmLinkTitle} message={texts.confirmLinkBody} className="btn btn-soft btn-sm">{linkPending ? "…" : texts.newLink}</ConfirmButton></form>
        {active ? (
          <form action={toggle}><ConfirmButton {...c} title={texts.confirmOffTitle} message={texts.confirmOffBody} className="btn btn-outline btn-sm" danger>{texts.off}</ConfirmButton></form>
        ) : (
          <form action={toggle}><button className="btn btn-primary btn-sm">{texts.on}</button></form>
        )}
      </div>
      <ShareCard r={shown} labels={labels} />
    </div>
  );
}
