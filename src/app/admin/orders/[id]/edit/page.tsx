import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { getT } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import OrderForm from "@/components/OrderForm";
import { orderFormLabels } from "@/lib/orderLabels";
import { updateOrder } from "../../actions";

export default async function EditOrderPage({ params, searchParams }: PageProps<"/admin/orders/[id]/edit">) {
  await requireAdmin();
  const { id } = await params;
  const { error } = await searchParams;
  const { t, lang } = await getT();
  const db = createServiceClient();
  const [order, areas] = await Promise.all([
    db.from("orders").select("*, order_items(*)").eq("id", id).maybeSingle(),
    db.from("areas").select("id,name_ar,name_en,governorate").order("governorate").order("name_ar"),
  ]);
  if (!order.data) notFound();
  const o = order.data;
  const gov = (g: string | null) => (g === "Giza" ? t("giza") : g === "Cairo" ? t("cairo") : g ?? "");
  const message = error === "fields" ? t("needFields") : error === "items" ? t("needItem") : error ? t("cError") : null;

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-extrabold tracking-tight">
        {t("editOrder")} <span className="num">#{o.order_number}</span>
      </h1>
      <OrderForm
        action={updateOrder.bind(null, id)}
        labels={orderFormLabels(t, "saveChanges")}
        areas={(areas.data ?? []).map((a) => ({ id: a.id, label: lang === "ar" ? a.name_ar : a.name_en, group: gov(a.governorate) }))}
        couriers={[]}
        initial={{
          customer_name: o.customer_name, customer_phone: o.customer_phone, address: o.address, area_id: o.area_id,
          customer_location_link: o.customer_location_link, notes: o.notes, delivery_date: o.delivery_date,
          items: (o.order_items ?? []).map((i: { product_name: string; size: string | null; quantity: number; price: number }) => ({
            name: i.product_name, size: i.size ?? "", qty: String(i.quantity), price: String(i.price),
          })),
        }}
        showCourier={false}
        cancelHref={`/admin/orders/${id}`}
        error={message}
      />
    </div>
  );
}
