import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { call, egp, pct } from "./api.js";

export default async () => {
  render(<MembershipPage />, document.body);
};

const LABEL = {
  cashback_earned: "Cashback earned", cashback_reversed: "Refund reversal", redemption: "LACED Cash used",
  redemption_restored: "LACED Cash returned", adjustment_credit: "Adjustment", adjustment_debit: "Adjustment",
};
const ERR = {
  below_minimum: "The minimum redemption is EGP 100.", insufficient_balance: "That is more than your available LACED Cash.",
  whole_pounds_only: "Please enter a whole amount in EGP.", open_redemption_exists: "You already have an active code.",
  shopify_unavailable: "We couldn't create your code. Please try again shortly.", account_suspended: "Redemptions are paused on this membership.",
  program_disabled: "LACED Cash is temporarily unavailable.", rate_limited: "Too many attempts. Please wait a minute.",
};

function MembershipPage() {
  const [w, setW] = useState(null);
  const [state, setState] = useState("loading");
  const [amount, setAmount] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => {
    setState("loading");
    call("/wallet").then((d) => { setW(d); setState("ready"); }).catch(() => setState("error"));
  };
  useEffect(load, []);

  if (state === "loading") return <s-page heading="My LACED Membership"><s-section><s-spinner /></s-section></s-page>;
  if (state === "error") {
    return (
      <s-page heading="My LACED Membership">
        <s-banner tone="critical" heading="We couldn't load your membership">
          <s-button onClick={load}>Try again</s-button>
        </s-banner>
      </s-page>
    );
  }

  const n = w.next_tier;
  const min = Number(w.rules?.min_minor) || 10000;
  const open = w.open_redemption;
  const redeem = async () => {
    setMsg("");
    if (!/^\d+$/.test(amount.trim())) { setMsg(ERR.whole_pounds_only); return; }
    setBusy(true);
    try {
      const r = await call("/redemptions", { method: "POST", body: JSON.stringify({ amount_minor: Number(amount) * 100, idempotency_key: crypto.randomUUID() }) });
      if (r.ok) { setAmount(""); load(); } else setMsg(ERR[r.error] || "Something went wrong.");
    } catch { setMsg("Something went wrong."); }
    setBusy(false);
  };
  const cancel = async () => { setBusy(true); try { await call(`/redemptions/${encodeURIComponent(open.code)}`, { method: "DELETE" }); } finally { setBusy(false); load(); } };

  return (
    <s-page heading="My LACED Membership">
      <s-section heading="WELCOME TO LACED MEMBERS CLUB">
        <s-stack direction="block" gap="base">
          <s-heading>{w.tier.name.toUpperCase()} MEMBER</s-heading>
          <s-text>Cashback rate: {pct(w.tier.cashback_bps)}</s-text>
          <s-badge tone={w.status === "suspended" ? "critical" : "success"}>{w.status === "suspended" ? "On hold" : "Active"}</s-badge>
        </s-stack>
      </s-section>

      <s-section heading="Your LACED Cash">
        <s-stack direction="block" gap="base">
          <s-heading>{egp(w.available_minor)}</s-heading>
          <s-text color="subdued">Pending {egp(w.pending_minor)} · Total earned {egp(w.total_earned_minor)} · Used {egp(w.total_redeemed_minor)}</s-text>
          {open ? (
            <s-banner tone="success" heading={`Your code: ${open.code}`}>
              <s-stack direction="block" gap="small-200">
                <s-text>Worth {egp(open.amount_minor)} on an order of {egp(open.min_subtotal_minor)} or more. Valid until {new Date(open.expires_at).toLocaleDateString("en-GB")}.</s-text>
                <s-button variant="secondary" disabled={busy} onClick={cancel}>Cancel code</s-button>
              </s-stack>
            </s-banner>
          ) : w.available_minor >= min && w.status !== "suspended" ? (
            <s-stack direction="block" gap="small-200">
              <s-text-field label="Amount to use (EGP)" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
              <s-text color="subdued">LACED Cash can cover up to {pct(w.rules?.cap_bps || 1000)} of an order and can't be combined with promo codes.</s-text>
              {msg ? <s-text tone="critical">{msg}</s-text> : null}
              <s-button variant="primary" loading={busy} onClick={redeem}>Create my code</s-button>
            </s-stack>
          ) : (
            <s-text color="subdued">You can use LACED Cash once you have {egp(min)}.</s-text>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Membership progress">
        {n ? (
          <s-stack direction="block" gap="small-200">
            <s-text>{egp(n.remaining_minor)} left to unlock {n.name.toUpperCase()}.</s-text>
            <s-text color="subdued">Lifetime spending {egp(w.lifetime_spend_minor)} of {egp(n.threshold_minor)}</s-text>
          </s-stack>
        ) : <s-text>You hold our highest membership.</s-text>}
      </s-section>

      <s-section heading="Benefits">
        <s-stack direction="block" gap="small-200">
          <s-text>Cashback on delivered orders: {pct(w.tier.cashback_bps)}</s-text>
          <s-text>Free shipping: {w.tier.free_shipping ? "active on your account" : w.tier.free_shipping_planned ? "launching soon" : "unlocks at Platinum"}</s-text>
          <s-text>Lifetime membership — your tier never expires</s-text>
        </s-stack>
      </s-section>

      <s-section heading="Activity">
        {(w.transactions || []).length === 0 && (w.pending_orders || []).length === 0 ? (
          <s-text color="subdued">No activity yet. Your first delivered order starts your LACED Cash.</s-text>
        ) : (
          <s-stack direction="block" gap="small-200">
            {(w.pending_orders || []).map((p) => (
              <s-text key={`p${p.order_name}`}>Pending cashback {p.order_name ? `· ${p.order_name}` : ""} — {egp(p.pending_minor)}</s-text>
            ))}
            {(w.transactions || []).map((t) => (
              <s-text key={t.id}>{new Date(t.created_at).toLocaleDateString("en-GB")} · {LABEL[t.entry_type] || "Transaction"}{t.order_name ? ` · ${t.order_name}` : ""} — {t.amount_minor > 0 ? "+" : ""}{egp(t.amount_minor)}</s-text>
            ))}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}
