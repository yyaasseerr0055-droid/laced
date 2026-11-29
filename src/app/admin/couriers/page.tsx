import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { getT, makeT } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { money } from "@/lib/format";
import { CourierCreateForm, CourierRowActions } from "@/components/CourierShare";
import Empty from "@/components/Empty";
import { IconBike } from "@/components/Icons";
import { createCourier, newLink, resetPin, toggleCourier } from "./actions";

export const metadata = { title: "Couriers" };

export default async function CouriersPage() {
  await requireAdmin();
  const { t } = await getT();
  const db = createServiceClient();
  const [couriers, open] = await Promise.all([
    db.from("couriers").select("id,name,phone,language,active,created_at").order("created_at"),
    db.from("orders").select("courier_id,cod_amount,status").in("status", ["assigned", "out_for_delivery", "postponed"]),
  ]);
  const counts: Record<string, { n: number; cash: number }> = {};
  (open.data ?? []).forEach((o) => {
    if (!o.courier_id) return;
    const c = (counts[o.courier_id] ??= { n: 0, cash: 0 });
    c.n += 1;
    if (o.status !== "postponed") c.cash += Number(o.cod_amount);
  });

  const labels = {
    ready: t("courierReady"), sendNow: t("sendThisNow"), link: t("link"), pin: t("pin"), copy: t("copy"), copied: t("copied"),
    whatsapp: t("sendOnWhatsapp"), waMsgAr: makeT("ar").t("waCourierMsg"), waMsgEn: makeT("en").t("waCourierMsg"),
    pinChanged: t("pinChanged"), linkChanged: t("linkChanged"),
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="h-title text-2xl sm:text-3xl">{t("couriersTitle")}</h1>
        <p className="text-muted">{t("couriersHint")}</p>
      </div>

      <CourierCreateForm
        action={createCourier}
        labels={labels}
        fields={{ name: t("courierName"), phone: t("courierPhone"), language: t("courierLanguage"), ar: t("langArabic"), en: t("langEnglish"), create: t("createCourier"), error: t("somethingWrong") }}
      />

      {(couriers.data ?? []).length === 0 ? (
        <Empty icon={<IconBike />} title={t("noCouriers")} hint={t("noCouriersHint")} />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {(couriers.data ?? []).map((c) => (
            <li key={c.id} className={`card card-pad space-y-4 !p-5 ${c.active ? "" : "opacity-70"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p dir="auto" className="truncate text-lg font-bold">{c.name}</p>
                  <p className="num text-sm text-muted">{c.phone ?? "—"} · {c.language === "en" ? "EN" : "عربي"}</p>
                </div>
                {c.active ? (
                  <Link href={`/admin/orders?courier=${c.id}`} className="text-end">
                    <p className="num h-title text-3xl">{counts[c.id]?.n ?? 0}</p>
                    <p className="text-xs text-muted">{t("openNow")}</p>
                  </Link>
                ) : (
                  <span className="pill" data-s="unavailable">{t("courierOff")}</span>
                )}
              </div>
              {c.active && (counts[c.id]?.cash ?? 0) > 0 && (
                <p className="rounded-xl bg-surface px-3 py-2 text-sm"><span className="text-muted">{t("cashWith")}: </span><span className="num font-semibold">{money(counts[c.id].cash)} {t("currency")}</span></p>
              )}
              <CourierRowActions
                resetAction={resetPin.bind(null, c.id)}
                linkAction={newLink.bind(null, c.id)}
                toggle={toggleCourier.bind(null, c.id, !c.active)}
                active={c.active}
                labels={labels}
                texts={{
                  newPin: t("newPin"), newLink: t("newLink"), off: t("turnOff"), on: t("turnOn"), cancel: t("cancel"), confirm: t("confirm"),
                  confirmPinTitle: t("confirmPinTitle"), confirmPinBody: t("confirmPinBody"), confirmLinkTitle: t("confirmLinkTitle"),
                  confirmLinkBody: t("confirmLinkBody"), confirmOffTitle: t("confirmOffTitle"), confirmOffBody: t("confirmOffBody"),
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
