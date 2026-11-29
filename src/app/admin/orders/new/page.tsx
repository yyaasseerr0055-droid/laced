import { requireAdmin } from "@/lib/admin";
import { getT } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import OrderForm from "@/components/OrderForm";
import { createOrder } from "../actions";
import { orderFormLabels } from "@/lib/orderLabels";

export const metadata = { title: "New order" };

export default async function NewOrderPage({ searchParams }: PageProps<"/admin/orders/new">) {
  await requireAdmin();
  const { t, lang } = await getT();
  const { error } = await searchParams;
  const db = createServiceClient();
  const [areas, couriers] = await Promise.all([
    db.from("areas").select("id,name_ar,name_en,governorate").eq("active", true).order("governorate").order("name_ar"),
    db.from("couriers").select("id,name").eq("active", true).order("name"),
  ]);
  const gov = (g: string | null) => (g === "Giza" ? t("giza") : g === "Cairo" ? t("cairo") : g ?? "");
  const message =
    error === "fields" ? t("needFields") : error === "items" ? t("needItem") : error === "phone" ? t("phoneLooksWrong") : error ? t("somethingWrong") : null;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="h-title text-2xl sm:text-3xl">{t("newOrder")}</h1>
      <OrderForm
        action={createOrder}
        labels={orderFormLabels(t)}
        areas={(areas.data ?? []).map((a) => ({ id: a.id, label: lang === "ar" ? a.name_ar : a.name_en, group: gov(a.governorate) }))}
        couriers={(couriers.data ?? []).map((c) => ({ id: c.id, label: c.name }))}
        showCourier
        cancelHref="/admin/orders"
        error={message}
      />
    </div>
  );
}
