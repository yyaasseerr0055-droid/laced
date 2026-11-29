import Link from "next/link";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { getT, type Key, type Status } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { dateTimeLabel } from "@/lib/format";
import StatusPill from "@/components/StatusPill";

type A = {
  id: number; new_status: Status; old_status: Status | null; note: string | null; created_at: string; read_at: string | null;
  reason_id: string | null; orders: { id: string; order_number: number; customer_name: string } | null; couriers: { name: string } | null;
};

async function markAllRead() {
  "use server";
  await requireAdmin();
  await createServiceClient().from("alerts").update({ read_at: new Date().toISOString() }).is("read_at", null);
  revalidatePath("/admin", "layout");
}

export default async function AlertsPage() {
  await requireAdmin();
  const { t, lang } = await getT();
  const db = createServiceClient();
  const [alerts, reasons] = await Promise.all([
    db.from("alerts").select("id,new_status,old_status,note,created_at,read_at,reason_id,orders(id,order_number,customer_name),couriers(name)").order("id", { ascending: false }).limit(100),
    db.from("reasons").select("id,name_ar,name_en"),
  ]);
  const rows = (alerts.data ?? []) as unknown as A[];
  const reasonText = (id: string | null) => {
    const r = (reasons.data ?? []).find((x) => x.id === id);
    return r ? (lang === "ar" ? r.name_ar : r.name_en) : "";
  };
  const unread = rows.filter((r) => !r.read_at).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">{t("alertsTitle")}</h1>
          <p className="text-muted">{t("alertsHint")}</p>
        </div>
        {unread > 0 && (
          <form action={markAllRead}><button className="btn btn-line btn-sm">{t("markAllRead")}</button></form>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="panel border-dashed p-10 text-center">
          <p className="text-lg font-bold">{t("noAlerts")}</p>
          <p className="mt-1 text-muted">{t("noAlertsHint")}</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((a) => (
            <li key={a.id}>
              <Link href={a.orders ? `/admin/orders/${a.orders.id}` : "#"} className={`panel flex items-start gap-4 p-4 transition-colors hover:bg-surface ${a.read_at ? "" : "border-foreground"}`}>
                <span className={`mt-2 h-3 w-3 shrink-0 rounded-full ${a.read_at ? "bg-line" : "bg-accent"}`} aria-label={a.read_at ? "read" : "unread"} />
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">
                    <span className="num">#{a.orders?.order_number}</span> · {a.orders?.customer_name}
                  </span>
                  <span className="block text-sm text-muted">{a.couriers?.name} · {dateTimeLabel(a.created_at, lang)}</span>
                  {(a.reason_id || a.note) && (
                    <span className="mt-1 block text-sm">
                      {a.reason_id && <span className="font-medium text-accent">{reasonText(a.reason_id)}</span>}
                      {a.reason_id && a.note ? " · " : ""}
                      {a.note}
                    </span>
                  )}
                </span>
                <StatusPill status={a.new_status} label={t(`status_${a.new_status}` as Key)} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
