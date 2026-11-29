import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { getT, STATUSES, type Key, type Status } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { dateLabel, dateTimeLabel, money, safeUrl, telHref, waHref } from "@/lib/format";
import StatusPill from "@/components/StatusPill";
import StatusForm from "@/components/StatusForm";
import { IconBack, IconChat, IconMap, IconPhone } from "@/components/Icons";
import { assignOrder, changeStatus } from "../actions";

type Hist = {
  id: number; event: string; old_status: Status | null; new_status: Status | null;
  old_courier_id: string | null; new_courier_id: string | null; reason_id: string | null;
  new_delivery_date: string | null; note: string | null; actor_type: string; actor_name: string | null; created_at: string;
};

export default async function OrderPage({ params, searchParams }: PageProps<"/admin/orders/[id]">) {
  await requireAdmin();
  const { id } = await params;
  const { error } = await searchParams;
  const { t, lang } = await getT();
  const db = createServiceClient();

  const [orderRes, histRes, couriersRes, reasonsRes] = await Promise.all([
    db.from("orders").select("*, order_items(*), areas(name_ar,name_en,governorate)").eq("id", id).maybeSingle(),
    db.from("order_history").select("*").eq("order_id", id).order("id", { ascending: false }),
    db.from("couriers").select("id,name,active").order("name"),
    db.from("reasons").select("id,kind,name_ar,name_en").order("sort_order"),
  ]);
  if (!orderRes.data) notFound();
  const o = orderRes.data;
  const history = (histRes.data ?? []) as Hist[];
  const couriers = couriersRes.data ?? [];
  const courierName = (cid: string | null) => couriers.find((c) => c.id === cid)?.name ?? "";
  const reasons = (reasonsRes.data ?? []).map((r) => ({ id: r.id, kind: r.kind, label: lang === "ar" ? r.name_ar : r.name_en }));
  const reasonLabel = (rid: string | null) => reasons.find((r) => r.id === rid)?.label ?? "";
  const closed = o.status === "delivered" || o.status === "returned";
  const map = safeUrl(o.customer_location_link);
  const items = (o.order_items ?? []) as { id: string; product_name: string; size: string | null; quantity: number; price: number }[];
  const areaName = o.areas ? (lang === "ar" ? o.areas.name_ar : o.areas.name_en) : "";
  const errText = error === "assign" ? t("cError") : error ?? null;

  return (
    <div className="space-y-6">
      <Link href="/admin/orders" className="inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-foreground">
        <IconBack />{t("navOrders")}
      </Link>

      {errText && <p role="alert" className="rounded-xl border-[1.5px] border-accent bg-accent-soft p-4 font-medium text-accent">{errText}</p>}

      <div className="tag" data-s={o.status}>
        <div className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-6">
          <div>
            <p className="text-sm text-muted">{t("orderNumber")}</p>
            <p className="order-no num text-6xl">#{o.order_number}</p>
          </div>
          <div className="text-end">
            <StatusPill status={o.status} label={t(`status_${o.status as Status}` as Key)} />
            {o.status === "postponed" && o.delivery_date && (
              <p className="mt-2 text-sm font-medium text-warn">{t("postponedTo")} {dateLabel(o.delivery_date, lang)}</p>
            )}
            <p className="mt-3 text-sm text-muted">{t("codTotal")}</p>
            <p className="num text-3xl font-extrabold tracking-tight">{money(o.cod_amount)} <span className="text-base font-medium text-muted">{t("currency")}</span></p>
          </div>
        </div>
        <div className="tag-cut" />
        <div className="grid gap-6 p-5 sm:grid-cols-2 sm:p-6">
          <div className="space-y-3">
            <p className="text-sm text-muted">{t("customer")}</p>
            <p dir="auto" className="text-xl font-bold">{o.customer_name}</p>
            <p className="num text-muted">{o.customer_phone}</p>
            <p dir="auto">{areaName && <span className="font-semibold">{areaName} · </span>}{o.address}</p>
            {o.notes && <p dir="auto" className="rounded-xl bg-surface p-3 text-sm">{o.notes}</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              <a href={telHref(o.customer_phone)} className="btn btn-line btn-sm"><IconPhone />{t("callCustomer")}</a>
              <a href={waHref(o.customer_phone)} target="_blank" rel="noopener" className="btn btn-soft btn-sm"><IconChat />{t("whatsappCustomer")}</a>
              {map && <a href={map} target="_blank" rel="noopener noreferrer" className="btn btn-soft btn-sm"><IconMap />{t("openMap")}</a>}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm text-muted">{t("items")}</p>
            <ul className="divide-y divide-line rounded-2xl border border-line">
              {items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 p-3">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{i.product_name}</span>
                    <span className="num text-xs text-muted">{i.size ? `${t("size")} ${i.size} · ` : ""}× {i.quantity}</span>
                  </span>
                  <span className="num font-bold">{money(Number(i.price) * i.quantity)}</span>
                </li>
              ))}
            </ul>
            {o.courier_notes && (
              <div className="mt-4 rounded-xl border border-dashed border-foreground p-3 text-sm">
                <p className="mb-1 font-semibold">{t("courierNotes")}</p>
                <p className="whitespace-pre-wrap break-words">{o.courier_notes}</p>
              </div>
            )}
          </div>
        </div>
        <div className="flex gap-3 border-t border-dashed border-line p-4 sm:px-6">
          <Link href={`/admin/orders/${id}/edit`} className="btn btn-soft btn-sm">{t("edit")}</Link>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel panel-pad space-y-4">
          <h2 className="text-lg font-bold">{o.courier_id ? t("reassignCourier") : t("assignCourier")}</h2>
          {o.courier_id && <p className="font-semibold">{t("courier")}: {courierName(o.courier_id)}</p>}
          {closed ? (
            <p className="text-muted">{t("closedOrder")}</p>
          ) : (
            <form action={assignOrder.bind(null, id)} className="space-y-3">
              <select name="courier_id" required defaultValue="" className="input">
                <option value="" disabled>{t("chooseCourier")}</option>
                {couriers.filter((c) => c.active).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
              <input name="note" className="input" placeholder={t("noteOptional")} />
              <button className="btn btn-ink" type="submit">{t("assign")}</button>
            </form>
          )}
        </section>

        <section className="panel panel-pad space-y-4">
          <h2 className="text-lg font-bold">{t("changeStatus")}</h2>
          <StatusForm
            action={changeStatus.bind(null, id)}
            statuses={STATUSES.filter((s) => s !== o.status).map((s) => ({ value: s, label: t(`status_${s}` as Key) }))}
            reasons={reasons}
            labels={{ newStatus: t("newStatus"), reason: t("reason"), chooseReason: t("chooseReason"), newDate: t("newDate"), note: t("noteOptional"), update: t("update") }}
          />
        </section>
      </div>

      <section className="panel panel-pad">
        <h2 className="mb-4 text-lg font-bold">{t("history")}</h2>
        <ol className="relative space-y-5 border-s-2 border-line ps-6">
          {history.map((h) => {
            const who = h.actor_type === "admin" ? t("admin") : h.actor_name || t("courier");
            return (
              <li key={h.id} className="relative">
                <span className={`absolute -start-[1.95rem] top-1.5 h-3 w-3 rounded-full border-2 border-white ${h.new_status === "failed" || h.new_status === "returned" ? "bg-accent" : "bg-foreground"}`} />
                <div className="flex flex-wrap items-center gap-2">
                  {h.event === "created" && <span className="font-semibold">{t("createdEvent")}</span>}
                  {h.event === "reassigned" && (
                    <span className="font-semibold">
                      {h.old_courier_id ? `${t("reassignedEvent")} ${courierName(h.old_courier_id)} ${t("to")} ` : `${t("assignedEvent")} `}
                      {courierName(h.new_courier_id)}
                    </span>
                  )}
                  {h.event === "status_changed" && h.new_status && (
                    <StatusPill status={h.new_status} label={t(`status_${h.new_status}` as Key)} />
                  )}
                </div>
                {h.reason_id && <p className="mt-1 text-sm font-medium text-accent">{reasonLabel(h.reason_id)}</p>}
                {h.new_delivery_date && <p className="mt-1 text-sm">{t("postponedTo")} {dateLabel(h.new_delivery_date, lang)}</p>}
                {h.note && <p className="mt-1 text-sm text-muted">{h.note}</p>}
                <p className="mt-1 text-xs text-muted">{who} · {dateTimeLabel(h.created_at, lang)}</p>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
