import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { getT } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import OrderForm from "@/components/OrderForm";
import { orderFormLabels } from "@/lib/orderLabels";
import { updateOrder } from "../../actions";

export const metadata = { title: "Edit order" };

type It = { id: string; product_name: string; description: string | null; variation: string | null; quantity: number; price: number; image_path: string | null; created_at: string };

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
  const message =
    error === "fields" ? t("needFields") : error === "items" ? t("needItem") : error === "phone" ? t("phoneLooksWrong") : error ? t("somethingWrong") : null;
  const items = ((o.order_items ?? []) as It[]).sort((a, b) => a.created_at.localeCompare(b.created_at));

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="h-title text-2xl sm:text-3xl">
        {t("editOrder")} <span className="num">#{o.order_number}</span>
      </h1>
      <OrderForm
        action={updateOrder.bind(null, id)}
        labels={orderFormLabels(t, "saveChanges")}
        areas={(areas.data ?? []).map((a) => ({ id: a.id, label: lang === "ar" ? a.name_ar : a.name_en, group: gov(a.governorate) }))}
        couriers={[]}
        initial={{
          customer_name: o.customer_name, customer_phone: o.customer_phone, additional_phone: o.additional_phone, address: o.address,
          area_id: o.area_id, customer_location_link: o.customer_location_link, notes: o.notes,
          delivery_instructions: o.delivery_instructions, delivery_date: o.delivery_date, store_order_ref: o.store_order_ref,
          items: items.map((i) => ({
            name: i.product_name, description: i.description ?? "", variation: i.variation ?? "", qty: String(i.quantity), price: String(i.price),
            imageUrl: i.image_path ? `/api/img/${i.id}` : null, imagePath: i.image_path,
          })),
        }}
        showCourier={false}
        cancelHref={`/admin/orders/${id}`}
        error={message}
      />
    </div>
  );
}
