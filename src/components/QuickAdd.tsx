"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { compressImage } from "@/lib/imageClient";
import { IconCamera, IconImage, IconPlus, IconSpark, IconTrash, IconWarn, IconX } from "./Icons";
import type { Draft, DraftItem } from "@/lib/quick.types";

type Opt = { id: string; label: string; group?: string };
type Img = { file: File; url: string };
type Labels = Record<string, string>;

const emptyItem = (): DraftItem => ({ name: "", description: "", variation: "", quantity: 1, price: null, image_index: null });

export default function QuickAdd({ labels: L, areas, couriers }: { labels: Labels; areas: Opt[]; couriers: Opt[] }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [images, setImages] = useState<Img[]>([]);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [courierId, setCourierId] = useState("");
  const [date, setDate] = useState("");
  const [flags, setFlags] = useState<Draft["flags"]>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);

  const addFiles = useCallback(async (files: File[]) => {
    const okFiles = files.filter((f) => f.type.startsWith("image/")).slice(0, 6);
    if (!okFiles.length) return;
    const done: Img[] = [];
    for (const f of okFiles) {
      try {
        const small = await compressImage(f);
        done.push({ file: small, url: URL.createObjectURL(small) });
      } catch { /* skip unreadable file */ }
    }
    setImages((cur) => [...cur, ...done].slice(0, 6));
  }, []);

  // Paste text or screenshots anywhere on the page (Ctrl+V / long-press paste).
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.some((f) => f.type.startsWith("image/"))) {
        e.preventDefault();
        void addFiles(files);
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addFiles]);

  useEffect(() => () => images.forEach((i) => URL.revokeObjectURL(i.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const errText = (code: string) =>
    ({ fields: L.needFields, phone: L.phoneLooksWrong, items: L.needItem, empty: L.quickEmpty, too_big: L.somethingWrong })[code] ?? L.somethingWrong;

  async function read() {
    if (!text.trim() && images.length === 0) { setError(L.quickEmpty); return; }
    setReading(true); setError(null);
    try {
      const fd = new FormData();
      fd.set("text", text);
      images.forEach((i) => fd.append("images", i.file));
      const res = await fetch("/api/admin/quick/analyze", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.draft) { setError(errText(data.error ?? "failed")); return; }
      const d = data.draft as Draft;
      setDraft(d);
      setFlags(d.flags);
    } catch {
      setError(L.somethingWrong);
    } finally { setReading(false); }
  }

  const patch = (p: Partial<Draft>, clear?: string) => {
    setDraft((d) => (d ? { ...d, ...p } : d));
    if (clear) setFlags((f) => { const n = { ...f }; delete n[clear]; return n; });
  };
  const patchItem = (idx: number, p: Partial<DraftItem>, clear?: string) => {
    setDraft((d) => (d ? { ...d, items: d.items.map((it, i) => (i === idx ? { ...it, ...p } : it)) } : d));
    if (clear) setFlags((f) => { const n = { ...f }; delete n[`items.${idx}.${clear}`]; return n; });
  };

  async function create() {
    if (!draft) return;
    setError(null);
    const digits = draft.customer_phone.replace(/\D/g, "");
    if (!draft.customer_name.trim() || !draft.address.trim() || digits.length < 8) { setError(!draft.customer_name.trim() || !draft.address.trim() ? L.needFields : L.phoneLooksWrong); return; }
    if (!draft.items.some((i) => i.name.trim() || i.variation.trim() || i.image_index != null || (i.price ?? 0) > 0)) { setError(L.needItem); return; }
    setCreating(true);
    try {
      const fd = new FormData();
      const used = new Map<number, number>();
      draft.items.forEach((it) => { if (it.image_index != null && images[it.image_index] && !used.has(it.image_index)) used.set(it.image_index, it.image_index); });
      used.forEach((_, idx) => fd.set(`image_${idx}`, images[idx].file));
      fd.set("payload", JSON.stringify({
        customer_name: draft.customer_name, customer_phone: draft.customer_phone, additional_phone: draft.additional_phone,
        area_id: draft.area_id, address: draft.address, location_link: draft.location_link,
        delivery_instructions: draft.delivery_instructions, notes: draft.notes, courier_id: courierId || null, delivery_date: date || null,
        items: draft.items.map((i) => ({ name: i.name, description: i.description, variation: i.variation, quantity: i.quantity, price: i.price ?? 0, image_index: i.image_index })),
      }));
      const res = await fetch("/api/admin/quick/create", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) { setError(errText(data.error ?? "save")); setCreating(false); return; }
      router.push(`/admin/orders/${data.id}?ok=created`);
      router.refresh();
    } catch {
      setError(L.somethingWrong); setCreating(false);
    }
  }

  function reset() {
    setDraft(null); setFlags({}); setText(""); setError(null); setCourierId(""); setDate("");
    images.forEach((i) => URL.revokeObjectURL(i.url)); setImages([]);
  }

  const fl = (k: string) => flags[k];
  const flagEl = (k: string) =>
    fl(k) ? <span className="flag" data-flag={fl(k)}><IconWarn className="!h-3.5 !w-3.5" />{fl(k) === "missing" ? L.quickMissing : L.quickCheck}</span> : null;

  // ---------- step 1: input ----------
  if (!draft) {
    return (
      <div className="space-y-4">
        <div
          className="dropzone p-4"
          data-over={over}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void addFiles(Array.from(e.dataTransfer.files)); }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={L.quickPlaceholder}
            className="input !min-h-40 !border-0 !p-1 !shadow-none"
            dir="auto"
            autoFocus
          />
          {images.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2.5">
              {images.map((img, i) => (
                <li key={img.url} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={img.url} alt="" className="thumb !h-20 !w-20" />
                  <button
                    type="button"
                    className="absolute -end-2 -top-2 grid h-6 w-6 place-items-center rounded-full bg-ink text-white shadow"
                    style={{ background: "var(--ink)" }}
                    onClick={() => { URL.revokeObjectURL(img.url); setImages((c) => c.filter((_, x) => x !== i)); }}
                    aria-label={L.removePhoto}
                  >
                    <IconX className="!h-3.5 !w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => fileRef.current?.click()}><IconImage />{L.quickChoose}</button>
            <button type="button" className="btn btn-outline btn-sm sm:hidden" onClick={() => camRef.current?.click()}><IconCamera />{L.quickCamera}</button>
            <p className="ms-auto hidden text-xs text-muted sm:block">{L.quickDrop}</p>
          </div>
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        </div>

        {error && <p role="alert" className="alert alert-bad">{error}</p>}

        <div className="flex gap-3">
          <button type="button" className="btn btn-accent btn-lg flex-1" onClick={read} disabled={reading}>
            <IconSpark />{reading ? L.quickReading : L.quickRead}
          </button>
          {(text || images.length > 0) && !reading && <button type="button" className="btn btn-soft btn-lg" onClick={reset}>{L.quickClear}</button>}
        </div>
        {reading && (
          <div className="space-y-3" aria-busy="true"><div className="skeleton h-12" /><div className="skeleton h-12" /><div className="skeleton h-28" /></div>
        )}
        <p className="text-center text-xs text-muted">{L.quickShortcut}</p>
      </div>
    );
  }

  // ---------- step 2: editable preview ----------
  const total = draft.items.reduce((a, i) => a + (i.price ?? 0) * (i.quantity || 0), 0);
  const groups = Array.from(new Set(areas.map((a) => a.group ?? "")));
  return (
    <div className="space-y-5 pb-24 lg:pb-0">
      <div className="card card-pad !p-5">
        <h2 className="text-lg font-bold">{L.quickPreview}</h2>
        <p className="text-sm text-muted">{L.quickPreviewHint}</p>
        {!draft.aiUsed && <p className="alert alert-warn mt-3">{L.quickFailAi}</p>}
        {draft.warnings.includes("total_mismatch") && <p className="alert alert-warn mt-3">{L.quickTotalMismatch}</p>}
      </div>

      {draft.images.length > 0 && (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {images.map((img) => (
            <div key={img.url} className="shrink-0 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.url} alt="" className="thumb !h-16 !w-16" />
            </div>
          ))}
        </div>
      )}

      <section className="card card-pad space-y-4 !p-5">
        <h3 className="font-bold">{L.customerSection}</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">{L.customerName}</span>
            <input className="input" dir="auto" value={draft.customer_name} data-flag={fl("customer_name")} onChange={(e) => patch({ customer_name: e.target.value }, "customer_name")} />
            {flagEl("customer_name")}
          </label>
          <label className="block">
            <span className="label">{L.customerPhone}</span>
            <input className="input" dir="ltr" inputMode="tel" value={draft.customer_phone} data-flag={fl("customer_phone")} onChange={(e) => patch({ customer_phone: e.target.value }, "customer_phone")} />
            {flagEl("customer_phone")}
          </label>
          <label className="block">
            <span className="label">{L.additionalPhone}</span>
            <input className="input" dir="ltr" inputMode="tel" value={draft.additional_phone} onChange={(e) => patch({ additional_phone: e.target.value })} />
          </label>
          <label className="block">
            <span className="label">{L.area}</span>
            <select className="input" value={draft.area_id ?? ""} data-flag={fl("area_id")} onChange={(e) => patch({ area_id: e.target.value || null }, "area_id")}>
              <option value="">{L.chooseArea}</option>
              {groups.map((g) => (
                <optgroup key={g} label={g}>
                  {areas.filter((a) => (a.group ?? "") === g).map((a) => (<option key={a.id} value={a.id}>{a.label}</option>))}
                </optgroup>
              ))}
            </select>
            {flagEl("area_id")}
          </label>
        </div>
        <label className="block">
          <span className="label">{L.address}</span>
          <textarea className="input" dir="auto" value={draft.address} data-flag={fl("address")} onChange={(e) => patch({ address: e.target.value }, "address")} />
          {flagEl("address")}
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">{L.locationLink}</span>
            <input className="input" dir="ltr" value={draft.location_link} onChange={(e) => patch({ location_link: e.target.value })} />
          </label>
          <label className="block">
            <span className="label">{L.deliveryDate}</span>
            <input className="input" type="date" dir="ltr" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <label className="block">
          <span className="label">{L.deliveryInstructions}</span>
          <input className="input" dir="auto" value={draft.delivery_instructions} onChange={(e) => patch({ delivery_instructions: e.target.value })} />
        </label>
        <label className="block">
          <span className="label">{L.notes}</span>
          <input className="input" dir="auto" value={draft.notes} onChange={(e) => patch({ notes: e.target.value })} />
        </label>
      </section>

      <section className="card card-pad space-y-4 !p-5">
        <h3 className="font-bold">{L.itemsSection}</h3>
        {draft.items.map((it, idx) => (
          <div key={idx} className="space-y-3 rounded-2xl bg-surface p-3.5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_5rem_7rem]">
              <label className="col-span-2 block sm:col-span-1">
                <span className="label">{L.product}</span>
                <input className="input" dir="auto" value={it.name} data-flag={fl(`items.${idx}.name`)} onChange={(e) => patchItem(idx, { name: e.target.value }, "name")} />
                {flagEl(`items.${idx}.name`)}
              </label>
              <label className="block">
                <span className="label">{L.qty}</span>
                <input className="input" dir="ltr" type="number" min={1} inputMode="numeric" value={it.quantity} onChange={(e) => patchItem(idx, { quantity: Math.max(1, parseInt(e.target.value, 10) || 1) })} />
              </label>
              <label className="block">
                <span className="label">{L.price}</span>
                <input className="input" dir="ltr" type="number" min={0} step="any" inputMode="decimal" value={it.price ?? ""} data-flag={fl(`items.${idx}.price`)} onChange={(e) => patchItem(idx, { price: e.target.value === "" ? null : Number(e.target.value) }, "price")} />
                {flagEl(`items.${idx}.price`)}
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block"><span className="label">{L.variation}</span><input className="input" dir="auto" value={it.variation} onChange={(e) => patchItem(idx, { variation: e.target.value })} /></label>
              <label className="block"><span className="label">{L.description}</span><input className="input" dir="auto" value={it.description} onChange={(e) => patchItem(idx, { description: e.target.value })} /></label>
            </div>
            {images.length > 0 && (
              <div>
                <span className="label">{L.quickUsePhoto}</span>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="chip" data-on={it.image_index == null} onClick={() => patchItem(idx, { image_index: null })}>{L.quickNoPhoto}</button>
                  {images.map((img, i) => (
                    <button key={img.url} type="button" onClick={() => patchItem(idx, { image_index: i })} aria-pressed={it.image_index === i}
                      className={`overflow-hidden rounded-xl border-2 ${it.image_index === i ? "border-accent" : "border-transparent"}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img.url} alt="" className="h-14 w-14 object-cover" />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {draft.items.length > 1 && (
              <button type="button" className="btn btn-ghost btn-sm text-bad" onClick={() => setDraft((d) => d && ({ ...d, items: d.items.filter((_, i) => i !== idx) }))}>
                <IconTrash className="!h-4 !w-4" />{L.removeItem}
              </button>
            )}
          </div>
        ))}
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setDraft((d) => d && ({ ...d, items: [...d.items, emptyItem()] }))}><IconPlus />{L.addItem}</button>
        <div className="flex items-center justify-between rounded-2xl px-5 py-4 text-white" style={{ background: "var(--ink)" }}>
          <span className="font-medium text-white/80">{L.codTotal}</span>
          <span className="num text-2xl font-bold">{total.toLocaleString("en-US")} <span className="text-sm font-medium text-white/60">{L.currency}</span></span>
        </div>
      </section>

      <section className="card card-pad space-y-3 !p-5">
        <h3 className="font-bold">{L.assignSection}</h3>
        {couriers.length === 0 ? <p className="text-sm text-muted">{L.quickNoCourier}</p> : (
          <select className="input" value={courierId} onChange={(e) => setCourierId(e.target.value)}>
            <option value="">{L.assignLater}</option>
            {couriers.map((c) => (<option key={c.id} value={c.id}>{c.label}</option>))}
          </select>
        )}
      </section>

      {error && <p role="alert" className="alert alert-bad">{error}</p>}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 p-3 pb-[calc(0.75rem+var(--safe-bottom))] backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0">
        <div className="mx-auto flex max-w-5xl gap-3">
          <button type="button" className="btn btn-accent btn-lg flex-1" onClick={create} disabled={creating}>
            {creating ? L.quickCreating : courierId ? L.quickConfirm : L.quickConfirmNoCourier}
          </button>
          <button type="button" className="btn btn-soft btn-lg" onClick={reset} disabled={creating}>{L.cancel}</button>
        </div>
      </div>
    </div>
  );
}
