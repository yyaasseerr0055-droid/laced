import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { getT, STATUSES, type Key, type Status } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { dateLabel, dateTimeLabel, money, safeUrl, telHref, waHref } from "@/lib/format";
import StatusPill from "@/components/StatusPill";
import StatusForm from "@/components/StatusForm";
import { IconBack, IconChat, IconEdit, IconMap, IconPhone, IconChevron } from "@/components/Icons";
import { assignOrder, changeStatus, confirmPayment } from "../actions";
import { bridgeEnabled } from "@/lib/deliveryEvents";

export const metadata = { title: "Order" };

type Hist = {
  id: number; event: string; old_status: Status | null; new_status: Status | null;
  old_courier_id: string | null; new_courier_id: string | null; reason_id: string | null;
  new_delivery_date: string | null; note: string | null; actor_type: string; actor_name: string | null; created_at: string;
};
type Item = { id: string; product_name: string; description: string | null; variation: string | null; quantity: number; price: number; image_path: string | null; created_at: string };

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
  const [newer, older] = await Promise.all([
    db.from("orders").select("id,order_number").gt("order_number", o.order_number).order("order_number", { ascending: true }).limit(1),
    db.from("orders").select("id,order_number").lt("order_number", o.order_number).order("order_number", { ascending: false }).limit(1),
  ]);
  const history = (histRes.data ?? []) as Hist[];
  const couriers = couriersRes.data ?? [];
  const courierName = (cid: string | null) => couriers.find((c) => c.id === cid)?.name ?? "";
  const reasons = (reasonsRes.data ?? []).map((r) => ({ id: r.id, kind: r.kind, label: lang === "ar" ? r.name_ar : r.name_en }));
  const reasonLabel = (rid: string | null) => reasons.find((r) => r.id === rid)?.label ?? "";
  const closed = o.status === "delivered" || o.status === "returned";
  const map = safeUrl(o.customer_location_link);
  const items = ((o.order_items ?? []) as Item[]).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const areaName = o.areas ? (lang === "ar" ? o.areas.name_ar : o.areas.name_en) : "";
  const gov = o.areas?.governorate === "Giza" ? t("giza") : o.areas?.governorate === "Cairo" ? t("cairo") : "";
  const errText = error ? t("somethingWrong") : null;
  const back = `/admin/orders/${id}`;
  const quick = (["out_for_delivery", "delivered", "unavailable"] as const).filter((s) => s !== o.status && !(closed));

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Link href="/admin/orders" className="inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-foreground">
          <IconBack />{t("navOrders")}
        </Link>
        <div className="flex gap-2">
          {newer.data?.[0] && (
            <Link href={`/admin/orders/${newer.data[0].id}`} className="btn btn-outline btn-sm" aria-label={t("prevOrder")}>
              <IconChevron className="rtl:rotate-180 ltr:rotate-180" /> <span className="num">#{newer.data[0].order_number}</span>
            </Link>
          )}
          {older.data?.[0] && (
            <Link href={`/admin/orders/${older.data[0].id}`} className="btn btn-outline btn-sm" aria-label={t("nextOrder")}>
              <span className="num">#{older.data[0].order_number}</span> <IconChevron className="rtl:rotate-180" />
            </Link>
          )}
        </div>
      </div>

      {errText && <p role="alert" className="alert alert-bad">{errText}</p>}

      <div className="card stripe overflow-hidden" data-s={o.status}>
        <div className="flex flex-wrap items-start justify-between gap-4 p-5 ps-6 sm:p-6 sm:ps-7">
          <div>
            <p className="text-sm text-muted">{t("orderNumber")}</p>
            <p className="num h-title text-4xl sm:text-5xl">#{o.order_number}</p>
          </div>
          <div className="text-end">
            <StatusPill status={o.status} label={t(`status_${o.status as Status}` as Key)} />
            {o.status === "postponed" && o.delivery_date && (
              <p className="mt-2 text-sm font-medium text-warn">{t("postponedTo")} {dateLabel(o.delivery_date, lang)}</p>
            )}
            <p className="mt-3 text-sm text-muted">{t("codTotal")}</p>
            <p className="num text-3xl font-bold tracking-tight">{money(o.cod_amount)} <span className="text-base font-medium text-muted">{t("currency")}</span></p>
          </div>
        </div>

        {quick.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t border-line px-5 py-3 ps-6 sm:px-6">
            <span className="self-center text-xs font-medium text-muted">{t("quickActions")}</span>
            {quick.map((s) => (
              <form key={s} action={changeStatus.bind(null, id, back)}>
                <input type="hidden" name="status" value={s} />
                <button className={`btn btn-sm ${s === "delivered" ? "btn-ok" : "btn-outline"}`}>{t(`status_${s}` as Key)}</button>
              </form>
            ))}
          </div>
        )}

        {closed || o.status === "failed" || o.status === "unavailable" ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 ps-6 sm:px-6">
            <p className="flex-1 text-sm text-muted">{t("reopenHint")}</p>
            <form action={changeStatus.bind(null, id, back)}>
              <input type="hidden" name="status" value={o.status === "delivered" ? "out_for_delivery" : o.courier_id ? "assigned" : "new"} />
              <input type="hidden" name="note" value={t("reopen")} />
              <button className="btn btn-outline btn-sm">{t("reopen")}</button>
            </form>
          </div>
        ) : null}

        <div className="grid gap-6 border-t border-line p-5 ps-6 sm:grid-cols-2 sm:p-6 sm:ps-7">
          <div className="space-y-3">
            <p className="text-sm font-medium text-muted">{t("customer")}</p>
            <p dir="auto" className="text-xl font-bold">{o.customer_name}</p>
            <p className="num text-muted">{o.customer_phone}{o.additional_phone ? ` · ${o.additional_phone}` : ""}</p>
            <p dir="auto">{(areaName || gov) && <span className="font-semibold">{[areaName, gov].filter(Boolean).join(" · ")} · </span>}{o.address}</p>
            {o.delivery_instructions && (
              <div className="rounded-xl bg-warn-soft p-3 text-sm"><p className="mb-0.5 font-semibold text-warn">{t("deliveryInstructions")}</p><p dir="auto">{o.delivery_instructions}</p></div>
            )}
            {o.notes && <p dir="auto" className="rounded-xl bg-surface p-3 text-sm">{o.notes}</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              <a href={telHref(o.customer_phone)} className="btn btn-outline btn-sm"><IconPhone />{t("call")}</a>
              <a href={waHref(o.customer_phone)} target="_blank" rel="noopener" className="btn btn-soft btn-sm"><IconChat />{t("whatsapp")}</a>
              {map && <a href={map} target="_blank" rel="noopener noreferrer" className="btn btn-soft btn-sm"><IconMap />{t("openMap")}</a>}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium text-muted">{t("items")}</p>
            <ul className="divide rounded-2xl border border-line">
              {items.map((i) => (
                <li key={i.id} className="flex items-center gap-3 p-3">
                  {i.image_path ? (
                    <a href={`/api/img/${i.id}`} target="_blank" rel="noopener">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/img/${i.id}`} alt={i.product_name} className="thumb" loading="lazy" />
                    </a>
                  ) : null}
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate font-semibold">{i.product_name}</span>
                    {(i.variation || i.description) && <span dir="auto" className="block truncate text-xs text-muted">{[i.variation, i.description].filter(Boolean).join(" · ")}</span>}
                    <span className="num text-xs text-muted">× {i.quantity} · {money(i.price)}</span>
                  </span>
                  <span className="num font-bold">{money(Number(i.price) * i.quantity)}</span>
                </li>
              ))}
            </ul>
            {o.courier_notes && (
              <div className="mt-4 rounded-xl border border-dashed border-line-2 p-3 text-sm" style={{ borderColor: "var(--line-2)" }}>
                <p className="mb-1 font-semibold">{t("courierNotes")}</p>
                <p className="whitespace-pre-wrap break-words" dir="auto">{o.courier_notes}</p>
              </div>
            )}
          </div>
        </div>
        {bridgeEnabled() && (
          <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-3 ps-6 sm:px-6">
            <div className="flex-1">
              <p className="text-sm font-semibold">{t("paymentSection")}{o.store_order_ref ? <span className="num ms-2 text-muted" dir="ltr">{o.store_order_ref}</span> : null}</p>
              <p className={`text-sm ${o.payment_confirmed_at ? "text-ok" : "text-muted"}`}>
                {o.payment_confirmed_at ? `${t("paymentConfirmed")} · ${dateTimeLabel(o.payment_confirmed_at, lang)}`
                  : o.status === "delivered" ? t("paymentNotConfirmed") : t("paymentOnlyDelivered")}
              </p>
            </div>
            {o.status === "delivered" && (
              <form action={confirmPayment.bind(null, id, !o.payment_confirmed_at)}>
                <button className={`btn btn-sm ${o.payment_confirmed_at ? "btn-outline" : "btn-ok"}`}>
                  {o.payment_confirmed_at ? t("unconfirmPayment") : t("confirmPayment")}
                </button>
              </form>
            )}
          </div>
        )}
        <div className="flex gap-3 border-t border-line p-4 ps-6 sm:px-6">
          <Link href={`/admin/orders/${id}/edit`} className="btn btn-soft btn-sm"><IconEdit />{t("edit")}</Link>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card card-pad space-y-4 !p-5">
          <h2 className="text-lg font-bold">{o.courier_id ? t("reassignCourier") : t("assignCourier")}</h2>
          {o.courier_id && <p className="font-semibold">{t("courier")}: {courierName(o.courier_id)}</p>}
          {closed ? (
            <p className="text-muted">{t("closedOrder")}</p>
          ) : (
            <form action={assignOrder.bind(null, id, back)} className="space-y-3">
              <select name="courier_id" required defaultValue="" className="input">
                <option value="" disabled>{t("chooseCourier")}</option>
                {couriers.filter((c) => c.active).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
              <input name="note" className="input" placeholder={t("noteOptional")} dir="auto" />
              <button className="btn btn-primary" type="submit">{t("assign")}</button>
            </form>
          )}
        </section>

        <section className="card card-pad space-y-4 !p-5">
          <h2 className="text-lg font-bold">{t("changeStatus")}</h2>
          <StatusForm
            action={changeStatus.bind(null, id, back)}
            statuses={STATUSES.filter((s) => s !== o.status).map((s) => ({ value: s, label: t(`status_${s}` as Key) }))}
            reasons={reasons}
            labels={{
              newStatus: t("newStatus"), reason: t("reason"), chooseReason: t("chooseReason"), newDate: t("newDate"), note: t("noteOptional"),
              update: t("update"), confirmTitle: t("confirmStatusTitle"), confirmBody: t("confirmStatusBody"), confirm: t("confirm"), cancel: t("cancel"),
            }}
          />
        </section>
      </div>

      <section className="card card-pad !p-5">
        <h2 className="mb-4 text-lg font-bold">{t("history")}</h2>
        <ol className="relative space-y-5 border-s-2 border-line ps-6">
          {history.map((h) => {
            const who = h.actor_type === "admin" ? t("admin") : h.actor_name || t("courier");
            return (
              <li key={h.id} className="relative">
                <span className={`absolute -start-[1.95rem] top-1.5 h-3 w-3 rounded-full border-2 border-white ${h.new_status === "failed" || h.new_status === "returned" ? "bg-bad" : "bg-foreground"}`} />
                <div className="flex flex-wrap items-center gap-2">
                  {h.event === "created" && <span className="font-semibold">{t("createdEvent")}</span>}
                  {h.event === "reassigned" && (
                    <span className="font-semibold">
                      {h.old_courier_id ? `${t("reassignedEvent")} ${courierName(h.old_courier_id)} ${t("to")} ` : `${t("assignedEvent")} `}
                      {courierName(h.new_courier_id)}
                    </span>
                  )}
                  {h.event === "status_changed" && h.new_status && <StatusPill status={h.new_status} label={t(`status_${h.new_status}` as Key)} />}
                </div>
                {h.reason_id && <p className="mt-1 text-sm font-medium text-bad">{reasonLabel(h.reason_id)}</p>}
                {h.new_delivery_date && <p className="mt-1 text-sm">{t("postponedTo")} {dateLabel(h.new_delivery_date, lang)}</p>}
                {h.note && <p dir="auto" className="mt-1 text-sm text-muted">{h.note}</p>}
                <p className="mt-1 text-xs text-muted">{who} · {dateTimeLabel(h.created_at, lang)}</p>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
