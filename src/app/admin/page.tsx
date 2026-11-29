import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { getT, STATUSES, type Key, type Status } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { cairoToday, dateLabel, dateTimeLabel, money } from "@/lib/format";
import StatusPill from "@/components/StatusPill";
import Empty from "@/components/Empty";
import { InstallPrompt } from "@/components/Pwa";
import { IconBox, IconChevron, IconSpark, IconPlus, IconWarn } from "@/components/Icons";

const nowMs = () => Date.now();

export const metadata = { title: "Home" };

type O = { id: string; order_number: number; customer_name: string; status: Status; courier_id: string | null; cod_amount: number; delivery_date: string | null; updated_at: string };

export default async function Dashboard() {
  await requireAdmin();
  const { t, lang } = await getT();
  const db = createServiceClient();
  const today = cairoToday();

  const [ordersRes, couriersRes, histRes, alertsRes] = await Promise.all([
    db.from("orders").select("id,order_number,customer_name,status,courier_id,cod_amount,delivery_date,updated_at").order("order_number", { ascending: false }).limit(2000),
    db.from("couriers").select("id,name,active").order("name"),
    db.from("order_history").select("order_id,new_status,created_at").eq("event", "status_changed").eq("new_status", "delivered").gte("created_at", new Date(nowMs() - 40 * 3600000).toISOString()),
    db.from("alerts").select("id,new_status,created_at,orders(id,order_number,customer_name),couriers(name)").order("id", { ascending: false }).limit(6),
  ]);

  if (ordersRes.error) {
    return (
      <Empty icon={<IconWarn />} title={t("dbError")} hint={t("dbErrorHint")} />
    );
  }

  const orders = (ordersRes.data ?? []) as O[];
  const couriers = couriersRes.data ?? [];
  const by: Record<string, number> = {};
  orders.forEach((o) => { by[o.status] = (by[o.status] ?? 0) + 1; });
  const sumCod = (list: O[]) => list.reduce((a, o) => a + Number(o.cod_amount), 0);

  const open = orders.filter((o) => ["new", "assigned", "out_for_delivery", "postponed"].includes(o.status));
  const withCouriers = orders.filter((o) => o.status === "assigned" || o.status === "out_for_delivery");
  const waiting = orders.filter((o) => o.status === "assigned");
  const deliveredToday = (histRes.data ?? []).filter((h) => new Date(h.created_at).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) === today).length;

  const attention = [
    ...orders.filter((o) => o.status === "new").map((o) => ({ o, why: t("unassigned"), tone: "warn" })),
    ...orders.filter((o) => o.status === "postponed" && o.delivery_date && o.delivery_date <= today).map((o) => ({ o, why: `${t("postponedTo")} ${dateLabel(o.delivery_date, lang)}`, tone: "warn" })),
    ...orders.filter((o) => (o.status === "failed" || o.status === "returned") && nowMs() - new Date(o.updated_at).getTime() < 72 * 3600000).map((o) => ({ o, why: t(`status_${o.status}` as Key), tone: "bad" })),
  ].slice(0, 6);

  const load = couriers
    .filter((c) => c.active)
    .map((c) => {
      const mine = open.filter((o) => o.courier_id === c.id);
      return { id: c.id, name: c.name, count: mine.length, cash: sumCod(mine.filter((o) => o.status !== "postponed")) };
    })
    .sort((a, b) => b.count - a.count);
  const maxLoad = Math.max(1, ...load.map((l) => l.count));
  const alerts = (alertsRes.data ?? []) as unknown as { id: number; new_status: Status; created_at: string; orders: { id: string; order_number: number; customer_name: string } | null; couriers: { name: string } | null }[];

  const kpi = (label: string, value: string, hint?: string, href?: string) => {
    const body = (
      <div className="card card-pad h-full !p-4 sm:!p-5">
        <p className="text-sm text-muted">{label}</p>
        <p className="num h-title mt-1 text-3xl">{value}</p>
        {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      </div>
    );
    return href ? <Link href={href} className="card-hover block rounded-[18px]">{body}</Link> : body;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h-title text-2xl sm:text-3xl">{t("navDashboard")}</h1>
        <p className="text-muted">{t("dashboardHint")}</p>
      </div>

      <InstallPrompt labels={{ title: t("installTitle"), install: t("installButton"), iosTitle: t("iosTitle"), iosStep1: t("iosStep1"), iosStep2: t("iosStep2"), dismiss: t("dismiss") }} />

      <section className="card overflow-hidden !border-0 text-white" style={{ background: "linear-gradient(135deg,#0f1115 0%,#1b2540 100%)" }}>
        <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
          <div className="max-w-md">
            <p className="text-xl font-bold">{t("quickHeroTitle")}</p>
            <p className="mt-1 text-sm text-white/70">{t("quickHeroHint")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/quick" className="btn btn-accent btn-lg"><IconSpark />{t("quickHeroButton")}</Link>
            <Link href="/admin/orders/new" className="btn btn-lg bg-white/10 text-white hover:bg-white/20"><IconPlus />{t("newOrderManual")}</Link>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpi(t("openOrders"), String(open.length), undefined, "/admin/orders")}
        {kpi(t("awaitingDelivery"), String(waiting.length), undefined, "/admin/orders?status=assigned")}
        {kpi(t("withCouriers"), String(withCouriers.length), undefined, "/admin/orders?status=out_for_delivery")}
        {kpi(t("deliveredToday"), String(deliveredToday), undefined, "/admin/orders?status=delivered")}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="col-span-2">{kpi(t("cashWithCouriers"), `${money(sumCod(withCouriers))} ${t("currency")}`, t("cashHint"))}</div>
        {kpi(t("statusPostponedShort"), String(by.postponed ?? 0), undefined, "/admin/orders?status=postponed")}
        {kpi(`${t("status_failed")} / ${t("status_returned")}`, String((by.failed ?? 0) + (by.returned ?? 0)), undefined, "/admin/orders?status=failed")}
      </div>

      {orders.length === 0 ? (
        <Empty icon={<IconBox />} title={t("noOrdersYet")} hint={t("noOrdersHint")} action={<Link href="/admin/quick" className="btn btn-accent"><IconSpark />{t("quickAdd")}</Link>} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="card !p-0">
            <div className="flex items-center justify-between p-4 pb-2"><h2 className="font-bold">{t("needsAttention")}</h2></div>
            {attention.length === 0 ? (
              <p className="p-4 pt-1 text-sm text-muted">{t("nothingNeedsAttention")}</p>
            ) : (
              <ul className="divide">
                {attention.map(({ o, why, tone }) => (
                  <li key={o.id + why}>
                    <Link href={`/admin/orders/${o.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${tone === "bad" ? "bg-bad" : "bg-[#e0a030]"}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold"><span className="num">#{o.order_number}</span> · <span dir="auto">{o.customer_name}</span></span>
                        <span className="block text-xs text-muted">{why}</span>
                      </span>
                      <IconChevron className="text-muted rtl:rotate-180" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card !p-0">
            <div className="flex items-center justify-between p-4 pb-2">
              <h2 className="font-bold">{t("courierWorkload")}</h2>
              <Link href="/admin/couriers" className="text-sm font-medium text-accent">{t("viewAll")}</Link>
            </div>
            {load.length === 0 ? (
              <p className="p-4 pt-1 text-sm text-muted">{t("noCourierYet")}</p>
            ) : (
              <ul className="divide">
                {load.map((l) => (
                  <li key={l.id}>
                    <Link href={`/admin/orders?courier=${l.id}`} className="block px-4 py-3 hover:bg-surface">
                      <div className="flex items-center justify-between gap-3">
                        <span className="truncate font-semibold">{l.name}</span>
                        <span className="num text-sm text-muted">{l.count} {t("openLabel")} · {money(l.cash)} {t("currency")}</span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface"><div className="h-full rounded-full bg-accent" style={{ width: `${(l.count / maxLoad) * 100}%` }} /></div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card !p-4">
            <h2 className="mb-3 font-bold">{t("ordersByStatus")}</h2>
            <ul className="space-y-2">
              {STATUSES.map((s) => (
                <li key={s}>
                  <Link href={`/admin/orders?status=${s}`} className="flex items-center justify-between rounded-xl px-2 py-1.5 hover:bg-surface">
                    <StatusPill status={s} label={t(`status_${s}` as Key)} />
                    <span className="num font-bold">{by[s] ?? 0}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section className="card !p-0">
            <div className="flex items-center justify-between p-4 pb-2">
              <h2 className="font-bold">{t("recentActivity")}</h2>
              <Link href="/admin/alerts" className="text-sm font-medium text-accent">{t("viewAll")}</Link>
            </div>
            {alerts.length === 0 ? (
              <p className="p-4 pt-1 text-sm text-muted">{t("noActivity")}</p>
            ) : (
              <ul className="divide">
                {alerts.map((a) => (
                  <li key={a.id}>
                    <Link href={a.orders ? `/admin/orders/${a.orders.id}` : "/admin/alerts"} className="flex items-center gap-3 px-4 py-3 hover:bg-surface">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold"><span className="num">#{a.orders?.order_number}</span> · {a.couriers?.name}</span>
                        <span className="block text-xs text-muted">{dateTimeLabel(a.created_at, lang)}</span>
                      </span>
                      <StatusPill status={a.new_status} label={t(`status_${a.new_status}` as Key)} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
