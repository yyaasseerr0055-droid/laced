import Link from "next/link";
import type { Metadata } from "next";
import { makeT, type Key, type Status } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { getCourierByToken, getCourierSession } from "@/lib/courier";
import { cairoToday, cairoTomorrow, dateLabel, money, safeUrl, telHref, waHref, waWebHref } from "@/lib/format";
import StatusPill from "@/components/StatusPill";
import PinForm from "@/components/PinForm";
import Brand from "@/components/Brand";
import { IconBox, IconChat, IconCheck, IconLock, IconMap, IconPhone } from "@/components/Icons";
import { courierStatus, lockApp, saveLocation, setCourierLanguage, verifyPin } from "./actions";

export const metadata: Metadata = {
  title: "Laced · Courier",
};

type Item = { id: string; product_name: string; size: string | null; quantity: number };
type Order = {
  id: string; order_number: number; customer_name: string; customer_phone: string; address: string; status: Status;
  cod_amount: number; delivery_date: string | null; notes: string | null; courier_notes: string | null;
  customer_location_link: string | null; areas: { name_ar: string; name_en: string } | null; order_items: Item[];
};

const TABS = ["today", "postponed", "done"] as const;
type Tab = (typeof TABS)[number];

export default async function CourierPage({ params, searchParams }: PageProps<"/c/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const courier = await getCourierByToken(token);

  if (!courier || !courier.active) {
    const { t, dir, lang } = makeT(courier?.language ?? "ar");
    return (
      <div dir={dir} lang={lang} className="grid min-h-screen place-items-center px-6">
        <div className="max-w-xs space-y-4 text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-surface"><IconLock /></span>
          <p className="text-lg font-bold">{t("cLinkOff")}</p>
        </div>
      </div>
    );
  }

  const { t, dir, lang } = makeT(courier.language);
  const session = await getCourierSession(token);

  if (!session) {
    const e = typeof sp.e === "string" ? sp.e : "";
    const locked = e === "locked" || (courier.pin_locked_until && new Date(courier.pin_locked_until) > new Date());
    return (
      <div dir={dir} lang={lang} className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-8 px-6 py-10">
        <Brand />
        <div className="settle space-y-5">
          <div>
            <p className="text-sm text-muted">{t("cHello")} {courier.name}</p>
            <h1 className="text-3xl font-extrabold tracking-tight">{t("cEnterPin")}</h1>
            <p className="mt-1 text-muted">{t("cEnterPinHint")}</p>
          </div>
          {locked ? (
            <p role="alert" className="rounded-xl border-[1.5px] border-accent bg-accent-soft p-4 font-medium text-accent">{t("cLocked")}</p>
          ) : (
            <>
              {e === "pin" && <p role="alert" className="rounded-xl border-[1.5px] border-accent bg-accent-soft p-4 font-medium text-accent">{t("cWrongPin")}</p>}
              <PinForm action={verifyPin.bind(null, token)} label={t("cEnterPin")} button={t("cOpen")} />
            </>
          )}
        </div>
      </div>
    );
  }

  const tab: Tab = (TABS as readonly string[]).includes(String(sp.tab)) ? (sp.tab as Tab) : "today";
  const db = createServiceClient();
  const { data } = await db
    .from("orders")
    .select("id,order_number,customer_name,customer_phone,address,status,cod_amount,delivery_date,notes,courier_notes,customer_location_link,areas(name_ar,name_en),order_items(id,product_name,size,quantity)")
    .eq("courier_id", courier.id)
    .order("updated_at", { ascending: false })
    .limit(200);
  const all = (data ?? []) as unknown as Order[];
  const groups: Record<Tab, Order[]> = {
    today: all.filter((o) => o.status === "assigned" || o.status === "out_for_delivery").sort((a, b) => a.order_number - b.order_number),
    postponed: all.filter((o) => o.status === "postponed").sort((a, b) => (a.delivery_date ?? "").localeCompare(b.delivery_date ?? "")),
    done: all.filter((o) => ["delivered", "returned", "failed", "unavailable"].includes(o.status)).sort((a, b) => b.order_number - a.order_number).slice(0, 30),
  };
  const list = groups[tab];

  const { data: reasonsData } = await db.from("reasons").select("id,kind,name_ar,name_en").eq("active", true).order("sort_order");
  const reasons = (reasonsData ?? []).map((r) => ({ id: r.id, kind: r.kind, label: lang === "ar" ? r.name_ar : r.name_en }));

  const tabLabel: Record<Tab, string> = { today: t("cTabToday"), postponed: t("cTabPostponed"), done: t("cTabDone") };
  const empty: Record<Tab, string> = { today: t("cNothingToday"), postponed: t("cNothingPostponed"), done: t("cNothingDone") };
  const otherLang = lang === "ar" ? "en" : "ar";
  const saved = typeof sp.saved === "string" ? sp.saved : "";
  const failedSave = sp.err === "1";
  const today = cairoToday();
  const tomorrow = cairoTomorrow();

  return (
    <div dir={dir} lang={lang} className="mx-auto min-h-screen max-w-md pb-28">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-white/95 px-4 py-3 backdrop-blur">
        <div className="min-w-0">
          <p className="text-xs text-muted">{t("cHello")}</p>
          <p className="truncate text-lg font-extrabold leading-tight">{courier.name}</p>
        </div>
        <div className="flex items-center gap-2">
          <form action={setCourierLanguage.bind(null, token, otherLang)}>
            <button className="btn btn-line btn-sm">{lang === "ar" ? "English" : "عربي"}</button>
          </form>
          <form action={lockApp.bind(null, token)}>
            <button className="btn btn-soft btn-sm" aria-label={t("cLogout")}><IconLock /></button>
          </form>
        </div>
      </header>

      <main className="space-y-4 px-4 pt-4">
        {failedSave && <p role="alert" className="rounded-xl border-[1.5px] border-accent bg-accent-soft p-3 text-sm font-medium text-accent">{t("cError")}</p>}

        {list.length === 0 && (
          <div className="panel border-dashed p-10 text-center">
            <span className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-surface"><IconBox /></span>
            <p className="font-bold">{empty[tab]}</p>
            {tab === "today" && <p className="mt-1 text-sm text-muted">{t("cNothingTodayHint")}</p>}
          </div>
        )}

        {list.map((o) => {
          const map = safeUrl(o.customer_location_link);
          const closed = tab === "done";
          const area = o.areas ? (lang === "ar" ? o.areas.name_ar : o.areas.name_en) : "";
          const bind = (fn: typeof courierStatus) => fn.bind(null, token, o.id, tab);
          return (
            <article key={o.id} className="tag settle" data-s={o.status}>
              <div className="flex items-start justify-between gap-3 p-4">
                <div>
                  <p className="order-no num text-4xl">#{o.order_number}</p>
                  {area && <p className="mt-1 text-sm font-semibold">{area}</p>}
                </div>
                <div className="text-end">
                  <StatusPill status={o.status} label={t(`status_${o.status}` as Key)} />
                  {o.status === "postponed" && o.delivery_date && (
                    <p className="mt-1 text-xs font-medium text-warn">{t("cDueOn")} {dateLabel(o.delivery_date, lang)}</p>
                  )}
                </div>
              </div>

              <div className="mx-4 flex items-center justify-between rounded-2xl border-[1.5px] border-dashed border-foreground px-4 py-3">
                <span className="text-sm font-medium">{t("cCollect")}</span>
                <span className="num text-3xl font-extrabold tracking-tight">{money(o.cod_amount)} <span className="text-sm font-medium text-muted">{t("currency")}</span></span>
              </div>

              <div className="tag-cut mt-4" />

              <div className="space-y-3 p-4">
                <div>
                  <p dir="auto" className="text-xl font-bold">{o.customer_name}</p>
                  <p dir="auto" className="mt-1">{o.address}</p>
                  {o.notes && <p dir="auto" className="mt-2 rounded-xl bg-surface p-3 text-sm">{o.notes}</p>}
                </div>

                <ul className="space-y-1 text-sm">
                  {o.order_items.map((i) => (
                    <li key={i.id} className="flex justify-between gap-3">
                      <span dir="auto" className="min-w-0 truncate font-medium">{i.product_name}</span>
                      <span className="num shrink-0 text-muted">{i.size ? `${i.size} · ` : ""}× {i.quantity}</span>
                    </li>
                  ))}
                </ul>

                {!closed && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <a href={telHref(o.customer_phone)} className="btn btn-ink !min-h-14"><IconPhone />{t("cCall")}</a>
                      <a href={waHref(o.customer_phone, t("waCustomerMsg"))} target="_blank" rel="noopener" className="btn btn-line !min-h-14"><IconChat />{t("cWhatsapp")}</a>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                      <a href={waWebHref(o.customer_phone, t("waCustomerMsg"))} target="_blank" rel="noopener" className="font-medium underline underline-offset-4">{t("cWhatsappWeb")}</a>
                      {map && <a href={map} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-accent"><IconMap />{t("cMap")}</a>}
                    </div>

                    <form action={saveLocation.bind(null, token, o.id, tab)} className="space-y-2 rounded-2xl bg-surface p-3">
                      <label className="block">
                        <span className="label">{t("cSaveLocation")}</span>
                        <textarea name="value" defaultValue={o.customer_location_link ?? o.courier_notes ?? ""} placeholder={t("cSaveLocationHint")} className="input !min-h-20" dir="auto" />
                      </label>
                      <div className="flex items-center gap-3">
                        <button className="btn btn-soft btn-sm" type="submit">{t("cSave")}</button>
                        {saved === o.id && <span className="inline-flex items-center gap-1 text-sm font-medium text-ok"><IconCheck />{t("cSaved")}</span>}
                      </div>
                    </form>

                    <div className="space-y-2 border-t border-dashed border-line pt-3">
                      {(o.status === "assigned" || o.status === "postponed") && (
                        <form action={bind(courierStatus)}>
                          <input type="hidden" name="status" value="out_for_delivery" />
                          <button className="btn btn-red btn-block !min-h-14 text-lg">{t("cStart")}</button>
                        </form>
                      )}

                      {o.status === "out_for_delivery" && (
                        <details className="rounded-2xl">
                          <summary className="btn btn-ok btn-block !min-h-14 text-lg">{t("cDelivered")}</summary>
                          <form action={bind(courierStatus)} className="mt-2 space-y-2 rounded-2xl bg-ok-soft p-3">
                            <input type="hidden" name="status" value="delivered" />
                            <p className="num text-center text-2xl font-extrabold">{money(o.cod_amount)} {t("currency")}</p>
                            <button className="btn btn-ok btn-block">{t("cDeliveredConfirm")}</button>
                          </form>
                        </details>
                      )}

                      <div className="grid grid-cols-1 gap-2">
                        <details>
                          <summary className="btn btn-soft btn-block">{t("cPostpone")}</summary>
                          <form action={bind(courierStatus)} className="mt-2 space-y-2 rounded-2xl bg-surface p-3">
                            <input type="hidden" name="status" value="postponed" />
                            <label className="block"><span className="label">{t("cPickDate")}</span>
                              <input name="new_date" type="date" required min={today} defaultValue={tomorrow} dir="ltr" className="input" /></label>
                            <button className="btn btn-ink btn-block">{t("cPostponeConfirm")}</button>
                          </form>
                        </details>

                        {o.status === "out_for_delivery" && (["returned", "failed"] as const).map((k) => (
                          <details key={k}>
                            <summary className="btn btn-soft btn-block">{k === "returned" ? t("cReturned") : t("cFailed")}</summary>
                            <form action={bind(courierStatus)} className="mt-2 space-y-2 rounded-2xl bg-accent-soft p-3">
                              <input type="hidden" name="status" value={k} />
                              <label className="block"><span className="label">{t("cPickReason")}</span>
                                <select name="reason_id" required defaultValue="" className="input">
                                  <option value="" disabled>{t("cPickReason")}</option>
                                  {reasons.filter((r) => r.kind === k).map((r) => (<option key={r.id} value={r.id}>{r.label}</option>))}
                                </select></label>
                              <button className="btn btn-red btn-block">{t("cSubmit")}</button>
                            </form>
                          </details>
                        ))}

                        <details>
                          <summary className="btn btn-soft btn-block">{t("cUnavailable")}</summary>
                          <form action={bind(courierStatus)} className="mt-2 space-y-2 rounded-2xl bg-surface p-3">
                            <input type="hidden" name="status" value="unavailable" />
                            <input name="note" className="input" placeholder={t("cUnavailableConfirm")} />
                            <button className="btn btn-ink btn-block">{t("cSubmit")}</button>
                          </form>
                        </details>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 mx-auto flex max-w-md border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur" aria-label="tabs">
        {TABS.map((k) => (
          <Link key={k} href={`/c/${token}?tab=${k}`} className="tabbar-link" aria-current={tab === k ? "page" : undefined}>
            <span className="num text-xl font-extrabold leading-none">{groups[k].length}</span>
            {tabLabel[k]}
          </Link>
        ))}
      </nav>
    </div>
  );
}

