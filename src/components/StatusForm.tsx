"use client";

import { useState } from "react";
import ConfirmButton from "./ConfirmButton";

type Reason = { id: string; kind: string; label: string };

export default function StatusForm({
  action, statuses, reasons, labels,
}: {
  action: (fd: FormData) => void | Promise<void>;
  statuses: { value: string; label: string }[];
  reasons: Reason[];
  labels: { newStatus: string; reason: string; chooseReason: string; newDate: string; note: string; update: string; confirmTitle: string; confirmBody: string; confirm: string; cancel: string };
}) {
  const [status, setStatus] = useState(statuses[0]?.value ?? "");
  const needsReason = status === "returned" || status === "failed";
  return (
    <form action={action} className="space-y-3">
      <label className="block">
        <span className="label">{labels.newStatus}</span>
        <select name="status" value={status} onChange={(e) => setStatus(e.target.value)} className="input">
          {statuses.map((s) => (<option key={s.value} value={s.value}>{s.label}</option>))}
        </select>
      </label>
      {needsReason && (
        <label className="block">
          <span className="label">{labels.reason}</span>
          <select name="reason_id" required className="input" defaultValue="">
            <option value="" disabled>{labels.chooseReason}</option>
            {reasons.filter((r) => r.kind === status).map((r) => (<option key={r.id} value={r.id}>{r.label}</option>))}
          </select>
        </label>
      )}
      {status === "postponed" && (
        <label className="block">
          <span className="label">{labels.newDate}</span>
          <input name="new_date" type="date" required dir="ltr" className="input" />
        </label>
      )}
      <label className="block">
        <span className="label">{labels.note}</span>
        <input name="note" className="input" dir="auto" />
      </label>
      <ConfirmButton className="btn btn-primary" title={labels.confirmTitle} message={labels.confirmBody} confirmLabel={labels.confirm} cancelLabel={labels.cancel}>
        {labels.update}
      </ConfirmButton>
    </form>
  );
}
