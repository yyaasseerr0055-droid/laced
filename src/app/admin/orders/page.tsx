import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { getT, STATUSES, type Key, type Status } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { dateLabel, money } from "@/lib/format";
import StatusPill from "@/components/StatusPill";
import { IconPlus, IconSearch } from "@/components/Icons";

type Row = {
  id: string; order_number: number; customer_name: string; customer_phone: string; status: Status;
  cod_amount: number; delivery_date: string | null; created_at: string;
  couriers: { name: string } | null; areas: { name_ar: string; name_en: string } | null;
};

export default async function OrdersPage({ searchParams }: PageProps<"/admin/orders">) {
  await requireAdmin();
  const { t, lang } = await getT();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const status = typeof sp.status === "string" && (STATUSES as readonly string[]).includes(sp.status) ? sp.status : "";
  const courier = typeof sp.courier === "string" ? sp.courier : "";

  const db = createServiceClient();
  let query = db
    .from("orders")
    .select("id,order_number,customer_name,customer_phone,status,cod_amount,delivery_date,created_at,couriers(name),areas(name_ar,name_en)")
    .order("order_number", { ascending: false })
    .limit(200);
  if (status) query = query.eq("status", status);
  if (courier === "none") query = query.is("courier_id", null);
  else if (/^[0-9a-f-]{36}$/.test(courier)) query = query.eq("courier_id", courier);
  if (q) {
    const clean = q.replace(/[,()%*]/g, " ").trim();
    const digits = clean.replace(/\D/g, "");
    const parts = [`customer_name.ilike.%${clean}%`, `customer_phone.ilike.%${clean}%`];
    if (/^#?\d{1,9}$/.test(clean)) parts.push(`order_number.eq.${clean.replace("#", "")}`);
    if (digits.length >= 4 && digits !== clean) parts.push(`customer_phone.ilike.%${digits}%`);
    query = query.or(parts.join(","));
  }

  const [{ data, error }, couriers] = await Promise.all([
    query,
    db.from("couriers").select("id,name").order("name"),
  ]);
  const rows = (data ?? []) as unknown as Row[];
  const href = (over: Record<string, string>) => {
    const p = new URLSearchParams();
    const next = { q, status, courier, ...over };
    Object.entries(next).forEach(([k, v]) => v && p.set(k, v));
    const s = p.toString();
    return `/admin/orders${s ? `?${s}` : ""}`;
  };
  const filtered = !!(q || status || courier);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-extrabold tracking-tight">{t("ordersTitle")}</h1>
        <Link href="/admin/orders/new" className="btn btn-red"><IconPlus />{t("addOrder")}</Link>
      </div>

      <form className="flex flex-col gap-3 sm:flex-row" action="/admin/orders">
        {status && <input type="hidden" name="status" value={status} />}
        <div className="relative flex-1">
          <IconSearch className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted" />
          <input name="q" defaultValue={q} placeholder={t("searchPlaceholder")} className="input !ps-12" />
        </div>
        <select name="courier" defaultValue={courier} className="input sm:max-w-56" aria-label={t("courier")}>
          <option value="">{t("allCouriers")}</option>
          <option value="none">{t("unassigned")}</option>
          {(couriers.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <button className="btn btn-ink" type="submit">{t("navOrders")}</button>
      </form>

      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        <Link href={href({ status: "" })} className={`btn btn-sm ${!status ? "btn-ink" : "btn-soft"}`}>{t("allStatuses")}</Link>
        {STATUSES.map((s) => (
          <Link key={s} href={href({ status: s })} className={`btn btn-sm ${status === s ? "btn-ink" : "btn-soft"}`}>
            {t(`status_${s}` as Key)}
          </Link>
        ))}
      </div>

      {error && <p role="alert" className="rounded-xl border-[1.5px] border-accent bg-accent-soft p-4 text-accent">{error.message}</p>}

      {rows.length === 0 ? (
        <div className="panel border-dashed p-10 text-center">
          <p className="text-lg font-bold">{filtered ? t("noResults") : t("noOrdersYet")}</p>
          {!filtered && <p className="mt-1 text-muted">{t("noOrdersHint")}</p>}
          {filtered ? (
            <Link href="/admin/orders" className="btn btn-soft mt-5">{t("clearFilters")}</Link>
          ) : (
            <Link href="/admin/orders/new" className="btn btn-ink mt-5"><IconPlus />{t("addOrder")}</Link>
          )}
        </div>
      ) : (
        <>
          <p className="text-sm text-muted"><span className="num">{rows.length}</span> {t("ordersShown")}</p>
          <ul className="space-y-3">
            {rows.map((o) => (
              <li key={o.id}>
                <Link href={`/admin/orders/${o.id}`} className="tag flex items-center gap-4 p-4 transition-shadow hover:shadow-[0_8px_28px_rgba(0,0,0,0.10)]" data-s={o.status}>
                  <span className="order-no num w-[4.5rem] shrink-0 text-2xl">#{o.order_number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-bold">{o.customer_name}</span>
                    <span className="block truncate text-sm text-muted">
                      {o.areas ? (lang === "ar" ? o.areas.name_ar : o.areas.name_en) : ""}
                      {" · "}
                      {o.couriers?.name ?? t("unassigned")}
                      {o.delivery_date ? ` · ${dateLabel(o.delivery_date, lang)}` : ""}
                    </span>
                  </span>
                  <span className="hidden text-end sm:block">
                    <span className="num block text-lg font-extrabold">{money(o.cod_amount)}</span>
                    <span className="block text-xs text-muted">{t("currency")}</span>
                  </span>
                  <StatusPill status={o.status} label={t(`status_${o.status}` as Key)} />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
