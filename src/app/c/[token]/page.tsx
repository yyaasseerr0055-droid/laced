import Link from "next/link";
import type { Metadata } from "next";
import { makeT, type Key, type Status } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { getCourierByToken, getCourierSession } from "@/lib/courier";
import { cairoToday, cairoTomorrow, dateLabel, money, safeUrl, telHref, waHref, waWebHref } from "@/lib/format";
import StatusPill from "@/components/StatusPill";
import PinForm from "@/components/PinForm";
import Brand from "@/components/Brand";
import Empty from "@/components/Empty";
import { InstallPrompt, Splash } from "@/components/Pwa";
import { IconBox, IconChat, IconCheck, IconLock, IconMap, IconPhone, IconTruck } from "@/components/Icons";
import { courierStatus, lockApp, saveLocation, setCourierLanguage, verifyPin } from "./actions";

export async function generateMetadata({ params }: PageProps<"/c/[token]">): Promise<Metadata> {
  const { token } = await params;
  return {
    title: "Courier",
    manifest: `/c/${token}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: "Delivery OS", statusBarStyle: "default" },
  };
}

type Item = { id: string; product_name: string; description: string | null; variation: string | null; quantity: number; image_path: string | null; created_at: string };
type Order = {
  id: string; order_number: number; customer_name: string; customer_phone: string; additional_phone: string | null; address: string; status: Status;
  cod_amount: number; delivery_date: string | null; notes: string | null; delivery_instructions: string | null; courier_notes: string | null;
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
          <span className="empty-icon !mb-0"><IconLock /></span>
          <p className="text-lg font-bold">{t("cLinkOff")}</p>
        </div>
      </div>
    );
  }

  const { t, dir, lang } = makeT(courier.language);
  const session = await getCourierSession(token);
  const installLabels = { title: t("installTitle"), install: t("installButton"), iosTitle: t("iosTitle"), iosStep1: t("iosStep1"), iosStep2: t("iosStep2"), dismiss: t("dismiss") };

  if (!session) {
    const e = typeof sp.e === "string" ? sp.e : "";
    const locked = e === "locked" || (courier.pin_locked_until && new Date(courier.pin_locked_until) > new Date());
    return (
      <div dir={dir} lang={lang} className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-5 py-10">
        <Splash />
        <Brand />
        <div className="card settle space-y-5 !p-6">
          <div>
            <p className="text-sm text-muted">{t("cHello")} {courier.name}</p>
            <h1 className="h-title text-2xl">{t("cEnterPin")}</h1>
            <p className="mt-1 text-muted">{t("cEnterPinHint")}</p>
          </div>
          {locked ? (
            <p role="alert" className="alert alert-bad">{t("cLocked")}</p>
          ) : (
            <>
              {e === "pin" && <p role="alert" className="alert alert-bad">{t("cWrongPin")}</p>}
              <PinForm action={verifyPin.bind(null, token)} label={t("cEnterPin")} button={t("cOpen")} />
            </>
          )}
        </div>
        <InstallPrompt labels={installLabels} />
      </div>
    );
  }

  const tab: Tab = (TABS as readonly string[]).includes(String(sp.tab)) ? (sp.tab as Tab) : "today";
  const db = createServiceClient();
  const { data } = await db
    .from("orders")
    .select("id,order_number,customer_name,customer_phone,additional_phone,address,status,cod_amount,delivery_date,notes,delivery_instructions,courier_notes,customer_location_link,areas(name_ar,name_en),order_items(id,product_name,description,variation,quantity,image_path,created_at)")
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
  const toCollect = groups.today.reduce((a, o) => a + Number(o.cod_amount), 0);

  return (
    <div dir={dir} lang={lang} className="mx-auto min-h-screen max-w-md pb-28">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-white/90 px-4 pb-3 pt-[calc(0.75rem+var(--safe-top))] backdrop-blur">
        <div className="min-w-0">
          <p className="text-xs text-muted">{t("cHello")}</p>
          <p dir="auto" className="truncate text-lg font-bold leading-tight">{courier.name}</p>
        </div>
        <div className="flex items-center gap-2">
          <form action={setCourierLanguage.bind(null, token, otherLang)}>
            <button className="btn btn-outline btn-sm">{lang === "ar" ? "English" : "عربي"}</button>
          </form>
          <form action={lockApp.bind(null, token)}>
            <button className="icon-btn !h-9 !w-9" aria-label={t("cLogout")}><IconLock className="!h-4 !w-4" /></button>
          </form>
        </div>
      </header>

      <main className="space-y-4 px-4 pt-4">
        <InstallPrompt labels={installLabels} />
        {failedSave && <p role="alert" className="alert alert-bad">{t("cError")}</p>}

        {tab === "today" && list.length > 0 && (
          <div className="flex items-center justify-between rounded-2xl px-4 py-3 text-white" style={{ background: "var(--ink)" }}>
            <span className="text-sm text-white/70">{list.length} · {t("cCollect")}</span>
            <span className="num text-xl font-bold">{money(toCollect)} <span className="text-xs font-medium text-white/60">{t("currency")}</span></span>
          </div>
        )}

        {list.length === 0 && <Empty icon={<IconBox />} title={empty[tab]} hint={tab === "today" ? t("cNothingTodayHint") : undefined} />}

        {list.map((o) => {
          const map = safeUrl(o.customer_location_link);
          const closed = tab === "done";
          const area = o.areas ? (lang === "ar" ? o.areas.name_ar : o.areas.name_en) : "";
          const bind = (fn: typeof courierStatus) => fn.bind(null, token, o.id, tab);
          const items = [...o.order_items].sort((a, b) => a.created_at.localeCompare(b.created_at));
          return (
            <article key={o.id} className="card stripe settle overflow-hidden" data-s={o.status}>
              <div className="flex items-start justify-between gap-3 p-4 ps-5">
                <div>
                  <p className="num h-title text-3xl">#{o.order_number}</p>
                  {area && <p dir="auto" className="mt-0.5 text-sm font-semibold">{area}</p>}
                </div>
                <div className="text-end">
                  <StatusPill status={o.status} label={t(`status_${o.status}` as Key)} />
                  {o.status === "postponed" && o.delivery_date && <p className="mt-1 text-xs font-medium text-warn">{t("cDueOn")} {dateLabel(o.delivery_date, lang)}</p>}
                </div>
              </div>

              <div className="mx-4 flex items-center justify-between rounded-2xl bg-surface px-4 py-3 ms-5">
                <span className="text-sm font-medium text-muted">{t("cCollect")}</span>
                <span className="num text-2xl font-bold tracking-tight">{money(o.cod_amount)} <span className="text-sm font-medium text-muted">{t("currency")}</span></span>
              </div>

              <div className="space-y-3 p-4 ps-5">
                <div>
                  <p dir="auto" className="text-xl font-bold">{o.customer_name}</p>
                  <p dir="auto" className="mt-1 text-base">{o.address}</p>
                </div>

                {o.delivery_instructions && (
                  <div className="rounded-xl bg-warn-soft p-3 text-sm">
                    <p className="mb-0.5 font-semibold text-warn">{t("cInstructions")}</p>
                    <p dir="auto">{o.delivery_instructions}</p>
                  </div>
                )}
                {o.notes && <p dir="auto" className="rounded-xl bg-surface p-3 text-sm">{o.notes}</p>}

                <ul className="divide rounded-2xl border border-line">
                  {items.map((i) => (
                    <li key={i.id} className="flex items-center gap-3 p-2.5">
                      {i.image_path && (
                        <a href={`/api/img/${i.id}`} target="_blank" rel="noopener" aria-label={i.product_name}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`/api/img/${i.id}`} alt="" className="thumb !h-16 !w-16" loading="lazy" />
                        </a>
                      )}
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block font-semibold leading-snug">{i.product_name}</span>
                        {(i.variation || i.description) && <span dir="auto" className="block text-sm text-muted">{[i.variation, i.description].filter(Boolean).join(" · ")}</span>}
                      </span>
                      <span className="num shrink-0 rounded-lg bg-surface px-2 py-1 text-sm font-bold">× {i.quantity}</span>
                    </li>
                  ))}
                </ul>

                {closed && o.status === "delivered" && (
                  <details>
                    <summary className="btn btn-outline btn-block cursor-pointer list-none">{t("cUndo")}</summary>
                    <form action={courierStatus.bind(null, token, o.id, "today")} className="mt-2 space-y-2 rounded-2xl bg-warn-soft p-3">
                      <input type="hidden" name="status" value="out_for_delivery" />
                      <input type="hidden" name="note" value={t("cUndoNote")} />
                      <button className="btn btn-primary btn-block">{t("cUndoConfirm")}</button>
                    </form>
                  </details>
                )}

                {!closed && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <a href={telHref(o.customer_phone)} className="btn btn-primary btn-lg"><IconPhone />{t("cCall")}</a>
                      <a href={waHref(o.customer_phone, t("waCustomerMsg"))} target="_blank" rel="noopener" className="btn btn-outline btn-lg"><IconChat />{t("cWhatsapp")}</a>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                      {o.additional_phone && <a href={telHref(o.additional_phone)} className="inline-flex items-center gap-1 font-semibold"><IconPhone className="!h-4 !w-4" />{t("cCall2")}</a>}
                      <a href={waWebHref(o.customer_phone, t("waCustomerMsg"))} target="_blank" rel="noopener" className="font-medium text-muted underline underline-offset-4">{t("cWhatsappWeb")}</a>
                    </div>
                    {map && (
                      <a href={map} target="_blank" rel="noopener noreferrer" className="btn btn-soft btn-block"><IconMap />{t("cMap")}</a>
                    )}

                    <div className="space-y-2 pt-1">
                      {(o.status === "assigned" || o.status === "postponed") && (
                        <form action={bind(courierStatus)}>
                          <input type="hidden" name="status" value="out_for_delivery" />
                          <button className="btn btn-accent btn-lg btn-block"><IconTruck />{t("cStart")}</button>
                        </form>
                      )}

                      {o.status === "out_for_delivery" && (
                        <details className="group">
                          <summary className="btn btn-ok btn-lg btn-block cursor-pointer list-none"><IconCheck />{t("cDelivered")}</summary>
                          <form action={bind(courierStatus)} className="mt-2 space-y-2 rounded-2xl bg-ok-soft p-3">
                            <input type="hidden" name="status" value="delivered" />
                            <p className="num text-center text-2xl font-bold">{money(o.cod_amount)} {t("currency")}</p>
                            <button className="btn btn-ok btn-block">{t("cDeliveredConfirm")}</button>
                          </form>
                        </details>
                      )}

                      <details>
                        <summary className="btn btn-outline btn-block cursor-pointer list-none">{t("cMore")}</summary>
                        <div className="mt-2 space-y-2">
                          <form action={saveLocation.bind(null, token, o.id, tab)} className="space-y-2 rounded-2xl bg-surface p-3">
                            <label className="block">
                              <span className="label">{t("cSaveLocation")}</span>
                              <textarea name="value" defaultValue={o.customer_location_link ?? o.courier_notes ?? ""} placeholder={t("cSaveLocationHint")} className="input !min-h-20" dir="auto" />
                            </label>
                            <div className="flex items-center gap-3">
                              <button className="btn btn-primary btn-sm" type="submit">{t("cSave")}</button>
                              {saved === o.id && <span className="inline-flex items-center gap-1 text-sm font-medium text-ok"><IconCheck className="!h-4 !w-4" />{t("cSaved")}</span>}
                            </div>
                          </form>

                          <details>
                            <summary className="btn btn-soft btn-block cursor-pointer list-none">{t("cPostpone")}</summary>
                            <form action={bind(courierStatus)} className="mt-2 space-y-2 rounded-2xl bg-surface p-3">
                              <input type="hidden" name="status" value="postponed" />
                              <label className="block"><span className="label">{t("cPickDate")}</span>
                                <input name="new_date" type="date" required min={today} defaultValue={tomorrow} dir="ltr" className="input" /></label>
                              <button className="btn btn-primary btn-block">{t("cPostponeConfirm")}</button>
                            </form>
                          </details>

                          {o.status === "out_for_delivery" && (["returned", "failed"] as const).map((k) => (
                            <details key={k}>
                              <summary className="btn btn-soft btn-block cursor-pointer list-none">{k === "returned" ? t("cReturned") : t("cFailed")}</summary>
                              <form action={bind(courierStatus)} className="mt-2 space-y-2 rounded-2xl bg-bad-soft p-3">
                                <input type="hidden" name="status" value={k} />
                                <label className="block"><span className="label">{t("cPickReason")}</span>
                                  <select name="reason_id" required defaultValue="" className="input">
                                    <option value="" disabled>{t("cPickReason")}</option>
                                    {reasons.filter((r) => r.kind === k).map((r) => (<option key={r.id} value={r.id}>{r.label}</option>))}
                                  </select></label>
                                <button className="btn btn-danger btn-block">{t("cSubmit")}</button>
                              </form>
                            </details>
                          ))}

                          <details>
                            <summary className="btn btn-soft btn-block cursor-pointer list-none">{t("cUnavailable")}</summary>
                            <form action={bind(courierStatus)} className="mt-2 space-y-2 rounded-2xl bg-surface p-3">
                              <input type="hidden" name="status" value="unavailable" />
                              <input name="note" className="input" placeholder={t("cUnavailableConfirm")} dir="auto" />
                              <button className="btn btn-primary btn-block">{t("cSubmit")}</button>
                            </form>
                          </details>
                        </div>
                      </details>
                    </div>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </main>

      <nav className="tabbar mx-auto max-w-md" style={{ gridTemplateColumns: "repeat(3, 1fr)" }} aria-label="tabs">
        {TABS.map((k) => (
          <Link key={k} href={`/c/${token}?tab=${k}`} className="tabbar-link" aria-current={tab === k ? "page" : undefined}>
            <span className="num text-xl font-bold leading-none">{groups[k].length}</span>
            {tabLabel[k]}
          </Link>
        ))}
      </nav>
    </div>
  );
}
