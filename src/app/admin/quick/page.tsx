import { requireAdmin } from "@/lib/admin";
import { getT } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import QuickAdd from "@/components/QuickAdd";

export const metadata = { title: "Quick Add" };

export default async function QuickPage() {
  await requireAdmin();
  const { t, lang } = await getT();
  const db = createServiceClient();
  const [areas, couriers] = await Promise.all([
    db.from("areas").select("id,name_ar,name_en,governorate").eq("active", true).order("governorate").order("name_ar"),
    db.from("couriers").select("id,name").eq("active", true).order("name"),
  ]);
  const gov = (g: string | null) => (g === "Giza" ? t("giza") : g === "Cairo" ? t("cairo") : g ?? "");
  const keys = [
    "customerSection", "customerName", "customerPhone", "additionalPhone", "area", "chooseArea", "address", "locationLink",
    "deliveryDate", "deliveryInstructions", "notes", "itemsSection", "product", "qty", "price", "variation", "description",
    "removeItem", "addItem", "codTotal", "currency", "assignSection", "assignLater", "cancel", "removePhoto", "needFields",
    "phoneLooksWrong", "needItem", "somethingWrong", "quickEmpty", "quickPlaceholder", "quickDrop", "quickChoose", "quickCamera",
    "quickRead", "quickReading", "quickClear", "quickShortcut", "quickPreview", "quickPreviewHint", "quickFailAi", "quickMissing",
    "quickCheck", "quickConfirm", "quickConfirmNoCourier", "quickCreating", "quickTotalMismatch", "quickUsePhoto", "quickNoPhoto",
    "quickNoCourier",
  ] as const;
  const labels = Object.fromEntries(keys.map((k) => [k, t(k)]));

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="h-title text-2xl sm:text-3xl">{t("quickTitle")}</h1>
        <p className="text-muted">{t("quickHint")}</p>
      </div>
      <QuickAdd
        labels={labels}
        areas={(areas.data ?? []).map((a) => ({ id: a.id, label: lang === "ar" ? a.name_ar : a.name_en, group: gov(a.governorate) }))}
        couriers={(couriers.data ?? []).map((c) => ({ id: c.id, label: c.name }))}
      />
    </div>
  );
}
