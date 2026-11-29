"use client";

import { useState } from "react";
import { IconPlus } from "./Icons";

type Opt = { id: string; label: string; group?: string };
type Item = { name: string; size: string; qty: string; price: string };
type Labels = Record<
  | "customerSection" | "customerName" | "customerPhone" | "area" | "chooseArea" | "address" | "locationLink" | "notes"
  | "itemsSection" | "product" | "size" | "qty" | "price" | "addItem" | "removeItem" | "codTotal"
  | "assignSection" | "assignLater" | "deliveryDate" | "save" | "cancel" | "currency",
  string
>;

export default function OrderForm({
  action,
  labels,
  areas,
  couriers,
  initial,
  showCourier,
  cancelHref,
  error,
}: {
  action: (fd: FormData) => void | Promise<void>;
  labels: Labels;
  areas: Opt[];
  couriers: Opt[];
  initial?: {
    customer_name: string; customer_phone: string; address: string; area_id: string | null;
    customer_location_link: string | null; notes: string | null; delivery_date: string | null; items: Item[];
  };
  showCourier: boolean;
  cancelHref: string;
  error?: string | null;
}) {
  const [items, setItems] = useState<Item[]>(initial?.items?.length ? initial.items : [{ name: "", size: "", qty: "1", price: "" }]);
  const total = items.reduce((a, i) => a + (Number(i.price) || 0) * (parseInt(i.qty, 10) || 0), 0);
  const set = (idx: number, key: keyof Item, value: string) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, [key]: value } : it)));

  const groups = Array.from(new Set(areas.map((a) => a.group ?? "")));

  return (
    <form action={action} className="space-y-6">
      {error && (
        <p role="alert" className="rounded-xl border-[1.5px] border-accent bg-accent-soft px-4 py-3 text-sm font-medium text-accent">
          {error}
        </p>
      )}

      <section className="panel panel-pad space-y-4">
        <h2 className="text-lg font-bold">{labels.customerSection}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">{labels.customerName}</span>
            <input name="customer_name" required defaultValue={initial?.customer_name} className="input" autoComplete="off" />
          </label>
          <label className="block">
            <span className="label">{labels.customerPhone}</span>
            <input name="customer_phone" required inputMode="tel" dir="ltr" defaultValue={initial?.customer_phone} className="input" placeholder="01XXXXXXXXX" />
          </label>
          <label className="block">
            <span className="label">{labels.area}</span>
            <select name="area_id" defaultValue={initial?.area_id ?? ""} className="input">
              <option value="">{labels.chooseArea}</option>
              {groups.map((g) => (
                <optgroup key={g} label={g}>
                  {areas.filter((a) => (a.group ?? "") === g).map((a) => (
                    <option key={a.id} value={a.id}>{a.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">{labels.deliveryDate}</span>
            <input name="delivery_date" type="date" dir="ltr" defaultValue={initial?.delivery_date ?? ""} className="input" />
          </label>
        </div>
        <label className="block">
          <span className="label">{labels.address}</span>
          <textarea name="address" required defaultValue={initial?.address} className="input" />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">{labels.locationLink}</span>
            <input name="customer_location_link" type="url" dir="ltr" defaultValue={initial?.customer_location_link ?? ""} className="input" placeholder="https://maps.google.com/..." />
          </label>
          <label className="block">
            <span className="label">{labels.notes}</span>
            <input name="notes" defaultValue={initial?.notes ?? ""} className="input" />
          </label>
        </div>
      </section>

      <section className="panel panel-pad space-y-4">
        <h2 className="text-lg font-bold">{labels.itemsSection}</h2>
        <div className="space-y-3">
          {items.map((it, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_5.5rem] gap-3 rounded-2xl bg-surface p-3 sm:grid-cols-[1fr_6rem_5rem_7rem_auto] sm:items-end">
              <label className="col-span-2 block sm:col-span-1">
                <span className="label">{labels.product}</span>
                <input name="item_name" value={it.name} onChange={(e) => set(idx, "name", e.target.value)} className="input" autoComplete="off" />
              </label>
              <label className="block">
                <span className="label">{labels.size}</span>
                <input name="item_size" value={it.size} onChange={(e) => set(idx, "size", e.target.value)} className="input" dir="ltr" />
              </label>
              <label className="block">
                <span className="label">{labels.qty}</span>
                <input name="item_qty" type="number" min={1} inputMode="numeric" value={it.qty} onChange={(e) => set(idx, "qty", e.target.value)} className="input" dir="ltr" />
              </label>
              <label className="block">
                <span className="label">{labels.price}</span>
                <input name="item_price" type="number" min={0} step="any" inputMode="decimal" value={it.price} onChange={(e) => set(idx, "price", e.target.value)} className="input" dir="ltr" />
              </label>
              {items.length > 1 && (
                <button type="button" className="btn btn-soft btn-sm col-span-2 sm:col-span-1" onClick={() => setItems((l) => l.filter((_, i) => i !== idx))}>
                  {labels.removeItem}
                </button>
              )}
            </div>
          ))}
        </div>
        <button type="button" className="btn btn-line btn-sm" onClick={() => setItems((l) => [...l, { name: "", size: "", qty: "1", price: "" }])}>
          <IconPlus />{labels.addItem}
        </button>
        <div className="flex items-center justify-between rounded-2xl border-[1.5px] border-dashed border-foreground px-5 py-4">
          <span className="font-semibold">{labels.codTotal}</span>
          <span className="num text-3xl font-extrabold tracking-tight">
            {total.toLocaleString("en-US")} <span className="text-base font-medium text-muted">{labels.currency}</span>
          </span>
        </div>
      </section>

      {showCourier && (
        <section className="panel panel-pad space-y-3">
          <h2 className="text-lg font-bold">{labels.assignSection}</h2>
          <select name="courier_id" defaultValue="" className="input">
            <option value="">{labels.assignLater}</option>
            {couriers.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </section>
      )}

      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn btn-red">{labels.save}</button>
        <a href={cancelHref} className="btn btn-soft">{labels.cancel}</a>
      </div>
    </form>
  );
}
