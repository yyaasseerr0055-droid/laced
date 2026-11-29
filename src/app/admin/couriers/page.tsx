import { requireAdmin } from "@/lib/admin";
import { getT } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { CourierCreateForm, CourierRowActions } from "@/components/CourierShare";
import { createCourier, newLink, resetPin, toggleCourier } from "./actions";

export default async function CouriersPage() {
  await requireAdmin();
  const { t } = await getT();
  const db = createServiceClient();
  const [couriers, open] = await Promise.all([
    db.from("couriers").select("id,name,phone,language,active,created_at").order("created_at"),
    db.from("orders").select("courier_id").in("status", ["assigned", "out_for_delivery", "postponed"]),
  ]);
  const counts: Record<string, number> = {};
  (open.data ?? []).forEach((o) => { if (o.courier_id) counts[o.courier_id] = (counts[o.courier_id] ?? 0) + 1; });

  const labels = {
    ready: t("courierReady"), sendNow: t("sendThisNow"), link: t("link"), pin: t("pin"), copy: t("copy"), copied: t("copied"),
    whatsapp: t("sendOnWhatsapp"), waMsgAr: "أهلاً {name}، ده رابط التوصيل الخاص بيك في Laced. افتحه واكتب الرقم السري عشان تشوف أوردراتك.",
    waMsgEn: "Hi {name}, this is your Laced delivery link. Open it and enter your PIN to see your orders.",
    pinChanged: t("pinChanged"), linkChanged: t("linkChanged"),
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">{t("couriersTitle")}</h1>
        <p className="text-muted">{t("couriersHint")}</p>
      </div>

      <CourierCreateForm
        action={createCourier}
        labels={labels}
        fields={{ name: t("courierName"), phone: t("courierPhone"), language: t("courierLanguage"), ar: t("langArabic"), en: t("langEnglish"), create: t("createCourier"), error: t("cError") }}
      />

      {(couriers.data ?? []).length === 0 ? (
        <div className="panel border-dashed p-10 text-center">
          <p className="text-lg font-bold">{t("noCouriers")}</p>
          <p className="mt-1 text-muted">{t("noCouriersHint")}</p>
        </div>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {(couriers.data ?? []).map((c) => (
            <li key={c.id} className={`panel panel-pad space-y-4 ${c.active ? "" : "opacity-70"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-xl font-extrabold">{c.name}</p>
                  <p className="num text-sm text-muted">{c.phone ?? "—"} · {c.language === "en" ? "EN" : "عربي"}</p>
                </div>
                <div className="text-end">
                  {c.active ? (
                    <>
                      <p className="order-no num text-4xl">{counts[c.id] ?? 0}</p>
                      <p className="text-xs text-muted">{t("openNow")}</p>
                    </>
                  ) : (
                    <span className="pill" data-s="unavailable">{t("courierOff")}</span>
                  )}
                </div>
              </div>
              <CourierRowActions
                resetAction={resetPin.bind(null, c.id)}
                linkAction={newLink.bind(null, c.id)}
                toggle={toggleCourier.bind(null, c.id, !c.active)}
                active={c.active}
                labels={labels}
                texts={{ newPin: t("newPin"), newLink: t("newLink"), off: t("turnOff"), on: t("turnOn") }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
