import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { call, egp, pct } from "./api.js";

export default async () => {
  render(<ProfileCard />, document.body);
};

function ProfileCard() {
  const [w, setW] = useState(null);
  const [err, setErr] = useState(false);
  useEffect(() => { call("/wallet").then(setW).catch(() => setErr(true)); }, []);
  if (err) return null;
  if (!w) return <s-section><s-spinner /></s-section>;
  return (
    <s-section heading="LACED Members Club">
      <s-stack direction="block" gap="small-200">
        <s-text>{w.tier.name.toUpperCase()} MEMBER · {pct(w.tier.cashback_bps)} cashback</s-text>
        <s-heading>{egp(w.available_minor)} LACED Cash</s-heading>
        <s-link href="extension:members-dashboard/">View my membership</s-link>
      </s-stack>
    </s-section>
  );
}
