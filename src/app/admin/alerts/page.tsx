import Link from "next/link";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { getT, type Key, type Status } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { dateTimeLabel } from "@/lib/format";
import StatusPill from "@/components/StatusPill";
import Empty from "@/components/Empty";
import { IconBell } from "@/components/Icons";

export const metadata = { title: "Alerts" };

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
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="h-title text-2xl sm:text-3xl">{t("alertsTitle")}</h1>
          <p className="text-muted">{t("alertsHint")}</p>
        </div>
        {unread > 0 && <form action={markAllRead}><button className="btn btn-outline btn-sm">{t("markAllRead")}</button></form>}
      </div>

      {rows.length === 0 ? (
        <Empty icon={<IconBell />} title={t("noAlerts")} hint={t("noAlertsHint")} />
      ) : (
        <ul className="space-y-2.5">
          {rows.map((a) => (
            <li key={a.id}>
              <Link href={a.orders ? `/admin/orders/${a.orders.id}` : "#"} className={`card card-hover flex items-start gap-3.5 p-4 ${a.read_at ? "" : "!border-accent/40 !bg-accent-soft/40"}`}>
                <span className={`mt-2 h-2.5 w-2.5 shrink-0 rounded-full ${a.read_at ? "bg-line" : "bg-accent"}`} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold"><span className="num">#{a.orders?.order_number}</span> · <span dir="auto">{a.orders?.customer_name}</span></span>
                  <span className="block text-sm text-muted">{a.couriers?.name} · {dateTimeLabel(a.created_at, lang)}</span>
                  {(a.reason_id || a.note) && (
                    <span className="mt-1 block text-sm">
                      {a.reason_id && <span className="font-medium text-bad">{reasonText(a.reason_id)}</span>}
                      {a.reason_id && a.note ? " · " : ""}
                      <span dir="auto">{a.note}</span>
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
