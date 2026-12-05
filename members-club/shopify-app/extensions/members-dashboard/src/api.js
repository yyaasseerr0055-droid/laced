import { API_BASE } from "./config.js";

export function egp(minor) {
  const m = Number(minor) || 0;
  const a = Math.abs(m);
  const c = a % 100;
  return `${m < 0 ? "-" : ""}EGP ${Math.floor(a / 100).toLocaleString("en-US")}${c ? "." + String(c).padStart(2, "0") : ""}`;
}
export const pct = (bps) => `${(Number(bps) || 0) / 100}%`;

/** Calls the LACED server with a fresh Shopify session token (the server verifies it and reads the customer from it). */
export async function call(path, init = {}) {
  const token = await shopify.sessionToken.get();
  const res = await fetch(`${API_BASE}/api/customer${path}`, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 422) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}
