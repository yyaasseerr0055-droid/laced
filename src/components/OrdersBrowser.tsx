"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import StatusPill from "./StatusPill";
import Modal from "./Modal";
import Empty from "./Empty";
import { IconBox, IconChat, IconDots, IconPhone, IconSearch, IconX } from "./Icons";
import { assignInline, statusInline } from "@/app/admin/orders/inline-actions";
import { norm } from "@/lib/textTools";

export type Row = {
  id: string; n: number; name: string; phone: string; address: string; area: string; courierId: string | null;
  status: string; cod: number; created: string; delivery: string | null; products: string; tel: string; wa: string;
  createdLabel: string;
};
type Labels = Record<string, string>;

const QUICK = ["out_for_delivery", "delivered", "unavailable"];
const ORDER = ["new", "assigned", "out_for_delivery", "postponed", "delivered", "returned", "failed", "unavailable"];

export default function OrdersBrowser({
  rows, couriers, statusLabels, L, initialStatus, initialCourier, today,
}: {
  rows: Row[]; couriers: { id: string; name: string }[]; statusLabels: Record<string, string>; L: Labels;
  initialStatus: string; initialCourier: string; today: string;
}) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(initialStatus);
  const [courier, setCourier] = useState(initialCourier);
  const [date, setDate] = useState("any");
  const [menu, setMenu] = useState<Row | null>(null);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const filtered = useMemo(() => {
    const nq = norm(q);
    const digits = q.replace(/\D/g, "");
    const day = (offset: number) => new Date(new Date(today + "T12:00:00Z").getTime() - offset * 86400000).toISOString().slice(0, 10);
    return rows.filter((r) => {
      if (status !== "all" && r.status !== status) return false;
      if (courier === "none" ? r.courierId : courier !== "all" && r.courierId !== courier) return false;
      if (date === "today" && r.created !== today) return false;
      if (date === "yesterday" && r.created !== day(1)) return false;
      if (date === "7" && r.created < day(6)) return false;
      if (!nq && !digits) return true;
      if (digits.length >= 3 && (String(r.n).includes(digits) || r.phone.replace(/\D/g, "").includes(digits))) return true;
      return nq ? norm(`${r.n} ${r.name} ${r.address} ${r.area} ${r.products}`).includes(nq) : false;
    });
  }, [rows, q, status, courier, date, today]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length };
    rows.forEach((r) => { c[r.status] = (c[r.status] ?? 0) + 1; });
    return c;
  }, [rows]);

  const filtersOn = q || status !== "all" || courier !== "all" || date !== "any";
  const clear = () => { setQ(""); setStatus("all"); setCourier("all"); setDate("any"); };

  const flash = (ok: boolean, text: string) => { setMsg({ ok, text }); setTimeout(() => setMsg(null), 3500); };
  const doAssign = (r: Row, cid: string) => { if (!cid) return; start(async () => { const ok = await assignInline(r.id, cid); flash(ok, ok ? L.ok_assigned : L.somethingWrong); }); };
  const doStatus = (r: Row, s: string) => { setMenu(null); start(async () => { const ok = await statusInline(r.id, s); flash(ok, ok ? L.ok_status : L.somethingWrong); }); };

  const assignSelect = (r: Row) => (
    <select
      className="input !min-h-9 !rounded-lg !py-1 text-sm"
      value={r.courierId ?? ""}
      disabled={pending || r.status === "delivered" || r.status === "returned"}
      aria-label={L.courier}
      onChange={(e) => doAssign(r, e.target.value)}
    >
      <option value="" disabled>{L.unassigned}</option>
      {couriers.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
    </select>
  );

  return (
    <div className="space-y-4">
      <div className="card card-pad space-y-3 !p-3 sm:!p-4">
        <div className="relative">
          <IconSearch className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={L.searchPlaceholder}
            className="input !ps-11"
            inputMode="search"
            dir="auto"
            aria-label={L.searchPlaceholder}
          />
          {q && <button type="button" className="icon-btn absolute end-1.5 top-1/2 -translate-y-1/2 !h-8 !w-8" onClick={() => setQ("")} aria-label={L.clearFilters}><IconX className="!h-4 !w-4" /></button>}
        </div>
        <div className="scroll-x -mx-1 flex gap-2 px-1">
          {["all", ...ORDER].map((s) => (
            <button key={s} type="button" className="chip" data-on={status === s} aria-pressed={status === s} onClick={() => setStatus(s)}>
              {s === "all" ? L.allStatuses : statusLabels[s]} <span className="count">{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:max-w-md">
          <select className="input !min-h-10 text-sm" value={courier} onChange={(e) => setCourier(e.target.value)} aria-label={L.courier}>
            <option value="all">{L.allCouriers}</option>
            <option value="none">{L.unassigned}</option>
            {couriers.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
          <select className="input !min-h-10 text-sm" value={date} onChange={(e) => setDate(e.target.value)} aria-label={L.colDate}>
            <option value="any">{L.dateAny}</option>
            <option value="today">{L.dateToday}</option>
            <option value="yesterday">{L.dateYesterday}</option>
            <option value="7">{L.date7}</option>
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between text-sm text-muted">
        <span><span className="num font-semibold text-foreground">{filtered.length}</span> {L.ordersShown}</span>
        {filtersOn && <button type="button" className="font-medium text-accent" onClick={clear}>{L.clearFilters}</button>}
      </div>

      {filtered.length === 0 ? (
        rows.length === 0 ? (
          <Empty icon={<IconBox />} title={L.noOrdersYet} hint={L.noOrdersHint} action={<Link href="/admin/quick" className="btn btn-accent">{L.quickAdd}</Link>} />
        ) : (
          <Empty icon={<IconSearch />} title={L.noResults} hint={L.noResultsHint} action={<button className="btn btn-outline" onClick={clear}>{L.clearFilters}</button>} />
        )
      ) : (
        <>
          {/* phones and tablets: cards */}
          <ul className="space-y-3 lg:hidden">
            {filtered.map((r) => (
              <li key={r.id} className="card stripe card-hover overflow-hidden" data-s={r.status}>
                <Link href={`/admin/orders/${r.id}`} className="block p-4 ps-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="num text-lg font-bold">#{r.n}</p>
                      <p dir="auto" className="truncate font-semibold">{r.name}</p>
                      <p dir="auto" className="truncate text-sm text-muted">{[r.area, r.address].filter(Boolean).join(" · ")}</p>
                    </div>
                    <div className="text-end">
                      <StatusPill status={r.status} label={statusLabels[r.status]} />
                      <p className="num mt-2 font-bold">{r.cod.toLocaleString("en-US")} <span className="text-xs font-medium text-muted">{L.currency}</span></p>
                    </div>
                  </div>
                </Link>
                <div className="flex items-center gap-2 border-t border-line px-3 py-2.5">
                  <div className="min-w-0 flex-1">{assignSelect(r)}</div>
                  <a href={r.tel} className="icon-btn" aria-label={L.call}><IconPhone /></a>
                  <a href={r.wa} target="_blank" rel="noopener" className="icon-btn" aria-label={L.whatsapp}><IconChat /></a>
                  <button type="button" className="icon-btn" onClick={() => setMenu(r)} aria-label={L.quickActions}><IconDots /></button>
                </div>
              </li>
            ))}
          </ul>

          {/* desktop: table */}
          <div className="card hidden overflow-hidden lg:block">
            <table className="table">
              <thead>
                <tr><th>{L.colOrder}</th><th>{L.colCustomer}</th><th>{L.colArea}</th><th>{L.colCourier}</th><th>{L.colStatus}</th><th className="text-end">{L.colCod}</th><th /></tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">
                      <Link href={`/admin/orders/${r.id}`} className="num font-bold hover:text-accent">#{r.n}</Link>
                      <p className="text-xs text-muted">{r.createdLabel}</p>
                    </td>
                    <td className="max-w-[16rem]">
                      <Link href={`/admin/orders/${r.id}`} dir="auto" className="block truncate font-semibold hover:text-accent">{r.name}</Link>
                      <p className="num text-xs text-muted">{r.phone}</p>
                    </td>
                    <td dir="auto" className="max-w-[10rem] truncate text-sm">{r.area || "—"}</td>
                    <td className="w-44">{assignSelect(r)}</td>
                    <td><StatusPill status={r.status} label={statusLabels[r.status]} /></td>
                    <td className="num text-end font-bold">{r.cod.toLocaleString("en-US")}</td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <a href={r.tel} className="icon-btn !h-9 !w-9" aria-label={L.call}><IconPhone /></a>
                        <a href={r.wa} target="_blank" rel="noopener" className="icon-btn !h-9 !w-9" aria-label={L.whatsapp}><IconChat /></a>
                        <button type="button" className="icon-btn !h-9 !w-9" onClick={() => setMenu(r)} aria-label={L.quickActions}><IconDots /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={!!menu} onClose={() => setMenu(null)} title={menu ? `#${menu.n} · ${menu.name}` : ""} closeLabel={L.close}>
        {menu && (
          <div className="space-y-2">
            <p className="label">{L.changeStatus}</p>
            {QUICK.filter((s) => s !== menu.status).map((s) => (
              <button key={s} type="button" className="btn btn-outline btn-block !justify-between" onClick={() => doStatus(menu, s)}>
                <span>{statusLabels[s]}</span><StatusPill status={s} label="" />
              </button>
            ))}
            <Link href={`/admin/orders/${menu.id}`} className="btn btn-soft btn-block">{L.moreOptions}</Link>
          </div>
        )}
      </Modal>

      {msg && (
        <div role="status" className="toast" data-kind={msg.ok ? "ok" : "error"}><span className="flex-1 font-medium">{msg.text}</span></div>
      )}
    </div>
  );
}
