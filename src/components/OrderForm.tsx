"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { IconPlus, IconTrash } from "./Icons";
import ImageField from "./ImageField";

type Opt = { id: string; label: string; group?: string };
export type FormItem = { name: string; description: string; variation: string; qty: string; price: string; imageUrl?: string | null; imagePath?: string | null };
export type OrderFormLabels = Record<string, string>;

const blank = (): FormItem => ({ name: "", description: "", variation: "", qty: "1", price: "" });

export default function OrderForm({
  action, labels, areas, couriers, initial, showCourier, cancelHref, error,
}: {
  action: (fd: FormData) => Promise<{ error?: string } | undefined>;
  labels: OrderFormLabels;
  areas: Opt[];
  couriers: Opt[];
  initial?: {
    customer_name: string; customer_phone: string; additional_phone: string | null; address: string; area_id: string | null;
    customer_location_link: string | null; notes: string | null; delivery_instructions: string | null; delivery_date: string | null; items: FormItem[];
    store_order_ref?: string | null;
  };
  showCourier: boolean;
  cancelHref: string;
  error?: string | null;
}) {
  const [pending, start] = useTransition();
  const [formError, setFormError] = useState<string | null>(error ?? null);
  const [items, setItems] = useState<FormItem[]>(initial?.items?.length ? initial.items : [blank()]);
  const [keys, setKeys] = useState<number[]>(() => (initial?.items?.length ? initial.items : [blank()]).map((_, i) => i));
  const [next, setNext] = useState(100);
  const total = items.reduce((a, i) => a + (Number(i.price) || 0) * (parseInt(i.qty, 10) || 0), 0);
  const set = (idx: number, key: keyof FormItem, value: string) =>
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, [key]: value } : it)));
  const groups = Array.from(new Set(areas.map((a) => a.group ?? "")));

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        // Submitted by script (not a plain form action) so nothing typed is ever cleared if something is wrong.
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const phone = String(fd.get("customer_phone") ?? "").replace(/[^\d+]/g, "");
        if (!/^\+?\d{8,15}$/.test(phone)) { setFormError(labels.phoneLooksWrong); return; }
        const hasItem = fd.getAll("item_name").some((v, i) =>
          String(v).trim() || String(fd.getAll("item_variation")[i] ?? "").trim() || Number(fd.getAll("item_price")[i]) > 0 ||
          (fd.getAll("item_image")[i] instanceof File && (fd.getAll("item_image")[i] as File).size > 0) || String(fd.getAll("item_path")[i] ?? "") !== "" );
        if (!hasItem) { setFormError(labels.needItem); return; }
        setFormError(null);
        start(async () => {
          const res = await action(fd);
          if (res?.error) {
            const map: Record<string, string> = { fields: labels.needFields, phone: labels.phoneLooksWrong, items: labels.needItem };
            setFormError(map[res.error] ?? labels.somethingWrong);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }
        });
      }}
    >
      {formError && <p role="alert" className="alert alert-bad">{formError}</p>}

      <section className="card card-pad space-y-4 !p-5">
        <h2 className="text-lg font-bold">{labels.customerSection}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">{labels.customerName}</span>
            <input name="customer_name" required defaultValue={initial?.customer_name} className="input" autoComplete="off" dir="auto" />
          </label>
          <label className="block">
            <span className="label">{labels.customerPhone}</span>
            <input name="customer_phone" required inputMode="tel" dir="ltr" defaultValue={initial?.customer_phone} className="input" placeholder="01XXXXXXXXX" />
          </label>
          <label className="block">
            <span className="label">{labels.additionalPhone} <span className="text-muted/70">({labels.optional})</span></span>
            <input name="additional_phone" inputMode="tel" dir="ltr" defaultValue={initial?.additional_phone ?? ""} className="input" placeholder="01XXXXXXXXX" />
          </label>
          <label className="block">
            <span className="label">{labels.area}</span>
            <select name="area_id" defaultValue={initial?.area_id ?? ""} className="input">
              <option value="">{labels.chooseArea}</option>
              {groups.map((g) => (
                <optgroup key={g} label={g}>
                  {areas.filter((a) => (a.group ?? "") === g).map((a) => (<option key={a.id} value={a.id}>{a.label}</option>))}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
        <label className="block">
          <span className="label">{labels.address}</span>
          <textarea name="address" required defaultValue={initial?.address} className="input" dir="auto" />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">{labels.locationLink}</span>
            <input name="customer_location_link" type="url" dir="ltr" defaultValue={initial?.customer_location_link ?? ""} className="input" placeholder="https://maps.google.com/..." />
          </label>
          <label className="block">
            <span className="label">{labels.deliveryDate}</span>
            <input name="delivery_date" type="date" dir="ltr" defaultValue={initial?.delivery_date ?? ""} className="input" />
          </label>
        </div>
        <label className="block">
          <span className="label">{labels.deliveryInstructions}</span>
          <input name="delivery_instructions" defaultValue={initial?.delivery_instructions ?? ""} className="input" dir="auto" />
        </label>
        <label className="block">
          <span className="label">{labels.notes}</span>
          <input name="notes" defaultValue={initial?.notes ?? ""} className="input" dir="auto" />
        </label>
        {labels.storeOrderRef ? (<label className="block">
          <span className="label">{labels.storeOrderRef}</span>
          <input name="store_order_ref" defaultValue={initial?.store_order_ref ?? ""} className="input" dir="ltr" placeholder="#1042" autoComplete="off" />
          {labels.storeOrderRefHint ? <span className="mt-1 block text-xs text-muted">{labels.storeOrderRefHint}</span> : null}
        </label>) : null}
      </section>

      <section className="card card-pad space-y-4 !p-5">
        <h2 className="text-lg font-bold">{labels.itemsSection}</h2>
        <div className="space-y-4">
          {items.map((it, idx) => (
            <div key={keys[idx]} className="space-y-3 rounded-2xl bg-surface p-3.5">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_5rem_7rem]">
                <label className="col-span-2 block sm:col-span-1">
                  <span className="label">{labels.product} <span className="text-muted/70">({labels.optional})</span></span>
                  <input name="item_name" value={it.name} onChange={(e) => set(idx, "name", e.target.value)} className="input" autoComplete="off" dir="auto" />
                </label>
                <label className="block">
                  <span className="label">{labels.qty}</span>
                  <input name="item_qty" type="number" min={1} inputMode="numeric" value={it.qty} onChange={(e) => set(idx, "qty", e.target.value)} className="input" dir="ltr" />
                </label>
                <label className="block">
                  <span className="label">{labels.price}</span>
                  <input name="item_price" type="number" min={0} step="any" inputMode="decimal" value={it.price} onChange={(e) => set(idx, "price", e.target.value)} className="input" dir="ltr" />
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="label">{labels.variation}</span>
                  <input name="item_variation" value={it.variation} onChange={(e) => set(idx, "variation", e.target.value)} className="input" dir="auto" />
                </label>
                <label className="block">
                  <span className="label">{labels.description}</span>
                  <input name="item_description" value={it.description} onChange={(e) => set(idx, "description", e.target.value)} className="input" dir="auto" />
                </label>
              </div>
              <input type="hidden" name="item_path" value={it.imagePath ?? ""} />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ImageField
                  name="item_image"
                  keepName="item_keep"
                  existingUrl={it.imageUrl}
                  labels={{ add: labels.addPhoto, change: labels.changePhoto, remove: labels.removePhoto }}
                />
                {items.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm text-bad"
                    onClick={() => { setItems((l) => l.filter((_, i) => i !== idx)); setKeys((k) => k.filter((_, i) => i !== idx)); }}
                  >
                    <IconTrash className="!h-4 !w-4" />{labels.removeItem}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => { setItems((l) => [...l, blank()]); setKeys((k) => [...k, next]); setNext((n) => n + 1); }}>
          <IconPlus />{labels.addItem}
        </button>
        <div className="flex items-center justify-between rounded-2xl bg-ink px-5 py-4 text-white" style={{ background: "var(--ink)" }}>
          <span className="font-medium text-white/80">{labels.codTotal}</span>
          <span className="num text-2xl font-bold tracking-tight">
            {total.toLocaleString("en-US")} <span className="text-sm font-medium text-white/60">{labels.currency}</span>
          </span>
        </div>
      </section>

      {showCourier && (
        <section className="card card-pad space-y-3 !p-5">
          <h2 className="text-lg font-bold">{labels.assignSection}</h2>
          <select name="courier_id" defaultValue="" className="input">
            <option value="">{labels.assignLater}</option>
            {couriers.map((c) => (<option key={c.id} value={c.id}>{c.label}</option>))}
          </select>
        </section>
      )}

      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn btn-primary btn-lg" disabled={pending}>{pending ? "…" : labels.save}</button>
        <Link href={cancelHref} className="btn btn-soft btn-lg">{labels.cancel}</Link>
      </div>
    </form>
  );
}
