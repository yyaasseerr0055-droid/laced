import type { Status } from "@/lib/i18n";

export default function StatusPill({ status, label }: { status: Status | string; label: string }) {
  return (
    <span className="pill" data-s={status}>
      {label}
    </span>
  );
}
