import Link from "next/link";
import { createServiceClient } from "@/lib/supabase";
import { getT, STATUSES, type Key, type Status } from "@/lib/i18n";
import { cairoToday, dateTimeLabel, money } from "@/lib/format";
import StatusPill from "@/components/StatusPill";
import { IconPlus } from "@/components/Icons";

type OrderRow = {
  id: string;
  order_number: number;
  customer_name: string;
  status: Status;
  cod_amount: number;
  couriers: { name: string } | null;
  areas: { name_ar: string; name_en: string } | null;
};
type AlertRow = {
  id: number;
  new_status: Status;
  created_at: string;
  read_at: string | null;
  orders: { id: string; order_number: number } | null;
  couriers: { name: string } | null;
};

async function load() {
  try {
    const db = createServiceClient();
    const [counts, onRoad, deliveredToday, attention, alerts] = await Promise.all([
      Promise.all(STATUSES.map((s) => db.from("orders").select("id", { count: "exact", head: true }).eq("status", s))),
      db.from("orders").select("cod_amount").eq("status", "out_for_delivery"),
      db.from("orders").select("id", { count: "exact", head: true }).eq("status", "delivered").eq("delivery_date", cairoToday()),
      db
        .from("orders")
        .select("id,order_number,customer_name,status,cod_amount,couriers(name),areas(name_ar,name_en)")
        .in("status", ["failed", "returned", "unavailable", "new"])
        .order("updated_at", { ascending: false })
        .limit(6),
      db
        .from("alerts")
        .select("id,new_status,created_at,read_at,orders(id,order_number),couriers(name)")
        .order("id", { ascending: false })
        .limit(6),
    ]);
    const bad = [...counts, onRoad, deliveredToday, attention, alerts].find((r) => r.error);
    if (bad?.error) return { error: bad.error.message };
    const byStatus: Record<string, number> = {};
    STATUSES.forEach((s, i) => (byStatus[s] = counts[i].count ?? 0));
    return {
      byStatus,
      cashOnRoad: (onRoad.data ?? []).reduce((a, r) => a + Number(r.cod_amount), 0),
      deliveredToday: deliveredToday.count ?? 0,
      attention: (attention.data ?? []) as unknown as OrderRow[],
      alerts: (alerts.data ?? []) as unknown as AlertRow[],
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Unknown error" };
  }
}

export default async function AdminPage() {
  const { t, lang } = await getT();
  const data = await load();

  if ("error" in data) {
    return (
      <div role="alert" className="panel panel-pad border-accent">
        <p className="font-bold text-accent">{t("dbError")}</p>
        <p className="mt-1 text-sm">{t("dbErrorHint")}</p>
        <p dir="ltr" className="mt-3 text-xs text-muted">{data.error}</p>
      </div>
    );
  }

  const { byStatus, cashOnRoad, deliveredToday, attention, alerts } = data;
  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
  const open = byStatus.new + byStatus.assigned + byStatus.out_for_delivery + byStatus.postponed;
  const flow: Status[] = ["new", "assigned", "out_for_delivery", "delivered"];
  const side: Status[] = ["postponed", "returned", "failed", "unavailable"];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">{t("dashboard")}</h1>
          <p className="text-muted">{t("dashboardHint")}</p>
        </div>
        <Link href="/admin/orders/new" className="btn btn-red"><IconPlus />{t("addOrder")}</Link>
      </div>

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="tag p-5">
          <p className="text-sm text-muted">{t("openOrders")}</p>
          <p className="order-no num mt-2 text-5xl">{open}</p>
        </div>
        <div className="panel p-5">
          <p className="text-sm text-muted">{t("onTheRoad")}</p>
          <p className="num mt-2 text-4xl font-extrabold tracking-tight">
            {money(cashOnRoad)} <span className="text-base font-medium text-muted">{t("currency")}</span>
          </p>
          <p className="mt-1 text-xs text-muted">{t("onTheRoadHint")}</p>
        </div>
        <div className="panel p-5">
          <p className="text-sm text-muted">{t("deliveredToday")}</p>
          <p className="num mt-2 text-4xl font-extrabold tracking-tight text-ok">{deliveredToday}</p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold">{t("ordersByStatus")}</h2>
        <div className="panel overflow-hidden">
          <div className="grid grid-cols-2 sm:grid-cols-4">
            {flow.map((s, i) => (
              <Link
                key={s}
                href={`/admin/orders?status=${s}`}
                className={`group relative p-5 transition-colors hover:bg-surface ${i % 2 === 1 ? "border-s border-line" : ""} ${i > 0 ? "sm:border-s sm:border-line" : ""} ${i >= 2 ? "border-t border-line sm:border-t-0" : ""}`}
              >
                <StatusPill status={s} label={t(`status_${s}` as Key)} />
                <p className="num mt-3 text-4xl font-extrabold tracking-tight">{byStatus[s]}</p>
                {i < 3 && <span aria-hidden className="absolute end-0 top-1/2 hidden h-2 w-2 -translate-y-1/2 translate-x-1 rotate-45 border-e-2 border-t-2 border-line sm:block rtl:-rotate-[135deg]" />}
              </Link>
            ))}
          </div>
          <div className="grid grid-cols-2 border-t border-line bg-surface/60 sm:grid-cols-4">
            {side.map((s, i) => (
              <Link
                key={s}
                href={`/admin/orders?status=${s}`}
                className={`flex items-center justify-between gap-2 p-4 transition-colors hover:bg-surface ${i > 0 ? "sm:border-s sm:border-line" : ""} ${i % 2 === 1 ? "border-s border-line sm:border-s" : ""} ${i >= 2 ? "border-t border-line sm:border-t-0" : ""}`}
              >
                <StatusPill status={s} label={t(`status_${s}` as Key)} />
                <span className="num text-2xl font-extrabold">{byStatus[s]}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {total === 0 ? (
        <div className="panel border-dashed p-10 text-center">
          <p className="text-lg font-bold">{t("noOrdersYet")}</p>
          <p className="mt-1 text-muted">{t("noOrdersHint")}</p>
          <Link href="/admin/orders/new" className="btn btn-ink mt-5"><IconPlus />{t("addOrder")}</Link>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <section>
            <h2 className="mb-3 text-lg font-bold">{t("needsAttention")}</h2>
            <div className="panel divide-y divide-line">
              {attention.length === 0 && <p className="p-5 text-muted">{t("nothingNeedsAttention")}</p>}
              {attention.map((o) => (
                <Link key={o.id} href={`/admin/orders/${o.id}`} className="flex items-center gap-3 p-4 transition-colors hover:bg-surface">
                  <span className="order-no num w-16 text-xl">#{o.order_number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{o.customer_name}</span>
                    <span className="block truncate text-xs text-muted">
                      {o.areas ? (lang === "ar" ? o.areas.name_ar : o.areas.name_en) : ""}
                      {o.couriers ? ` · ${o.couriers.name}` : o.status === "new" ? ` · ${t("unassigned")}` : ""}
                    </span>
                  </span>
                  <StatusPill status={o.status} label={t(`status_${o.status}` as Key)} />
                </Link>
              ))}
            </div>
          </section>
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-bold">{t("recentActivity")}</h2>
              <Link href="/admin/alerts" className="text-sm font-medium underline underline-offset-4">{t("viewAll")}</Link>
            </div>
            <div className="panel divide-y divide-line">
              {alerts.length === 0 && <p className="p-5 text-muted">{t("noActivity")}</p>}
              {alerts.map((a) => (
                <Link key={a.id} href={a.orders ? `/admin/orders/${a.orders.id}` : "/admin/alerts"} className="flex items-center gap-3 p-4 transition-colors hover:bg-surface">
                  {!a.read_at && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent" aria-label="unread" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      #{a.orders?.order_number} · {a.couriers?.name}
                    </span>
                    <span className="block text-xs text-muted">{dateTimeLabel(a.created_at, lang)}</span>
                  </span>
                  <StatusPill status={a.new_status} label={t(`status_${a.new_status}` as Key)} />
                </Link>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
