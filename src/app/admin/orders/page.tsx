import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { getT, pick, STATUSES, type Key } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { cairoToday, dateLabel, telHref, waHref } from "@/lib/format";
import OrdersBrowser, { type Row } from "@/components/OrdersBrowser";
import { IconPlus, IconSpark } from "@/components/Icons";

export const metadata = { title: "Orders" };

type Db = {
  id: string; order_number: number; customer_name: string; customer_phone: string; address: string; courier_id: string | null;
  status: string; cod_amount: number; created_at: string; delivery_date: string | null;
  areas: { name_ar: string; name_en: string } | null; order_items: { product_name: string }[];
};

export default async function OrdersPage({ searchParams }: PageProps<"/admin/orders">) {
  await requireAdmin();
  const { t, lang } = await getT();
  const sp = await searchParams;
  const db = createServiceClient();
  const [orders, couriers] = await Promise.all([
    db.from("orders")
      .select("id,order_number,customer_name,customer_phone,address,courier_id,status,cod_amount,created_at,delivery_date,areas(name_ar,name_en),order_items(product_name)")
      .order("order_number", { ascending: false })
      .limit(500),
    db.from("couriers").select("id,name").eq("active", true).order("name"),
  ]);

  const cairoDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  const rows: Row[] = ((orders.data ?? []) as unknown as Db[]).map((o) => ({
    id: o.id, n: o.order_number, name: o.customer_name, phone: o.customer_phone, address: o.address,
    area: o.areas ? (lang === "ar" ? o.areas.name_ar : o.areas.name_en) : "", courierId: o.courier_id, status: o.status,
    cod: Number(o.cod_amount), created: cairoDay(o.created_at), delivery: o.delivery_date,
    products: o.order_items.map((i) => i.product_name).join(" "), tel: telHref(o.customer_phone), wa: waHref(o.customer_phone, t("waCustomerMsg")),
    createdLabel: dateLabel(o.created_at, lang),
  }));

  const keys = [
    "searchPlaceholder", "allStatuses", "allCouriers", "courier", "unassigned", "colDate", "dateAny", "dateToday", "dateYesterday", "date7",
    "ordersShown", "clearFilters", "noOrdersYet", "noOrdersHint", "noResults", "noResultsHint", "quickAdd", "currency", "call", "whatsapp",
    "colOrder", "colCustomer", "colArea", "colCourier", "colStatus", "colCod", "quickActions", "changeStatus", "moreOptions", "close",
    "somethingWrong",
  ] as const;
  const L = { ...Object.fromEntries(keys.map((k) => [k, t(k)])), ...pick(lang, "ok_") };
  const statusLabels = Object.fromEntries(STATUSES.map((s) => [s, t(`status_${s}` as Key)]));
  const status = typeof sp.status === "string" && (STATUSES as readonly string[]).includes(sp.status) ? sp.status : "all";
  const courier = typeof sp.courier === "string" ? sp.courier : "all";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="h-title text-2xl sm:text-3xl">{t("ordersTitle")}</h1>
        <div className="flex gap-2">
          <Link href="/admin/orders/new" className="btn btn-outline btn-sm"><IconPlus />{t("newOrderManual")}</Link>
          <Link href="/admin/quick" className="btn btn-accent btn-sm"><IconSpark />{t("quickAdd")}</Link>
        </div>
      </div>
      <OrdersBrowser
        rows={rows}
        couriers={couriers.data ?? []}
        statusLabels={statusLabels}
        L={L as Record<string, string>}
        initialStatus={status}
        initialCourier={courier}
        today={cairoToday()}
      />
    </div>
  );
}
