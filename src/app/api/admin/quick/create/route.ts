import { getAdmin } from "@/lib/admin";
import { createServiceClient } from "@/lib/supabase";
import { cleanItem, cleanPhone, createOrderRecord, sameOrigin, validImage, type ItemInput } from "@/lib/orders";
import { safeUrl } from "@/lib/format";

export const dynamic = "force-dynamic";

type Payload = {
  customer_name?: string; customer_phone?: string; additional_phone?: string; area_id?: string | null; address?: string;
  location_link?: string; delivery_instructions?: string; notes?: string; courier_id?: string | null; delivery_date?: string | null;
  items?: { name?: string; description?: string; variation?: string; quantity?: number; price?: number; image_index?: number | null }[];
};

/** Creates the order after the admin has checked and confirmed the draft. Everything is validated again here. */
export async function POST(req: Request) {
  if (!(await getAdmin())) return Response.json({ error: "auth" }, { status: 401 });
  if (!sameOrigin(req)) return Response.json({ error: "origin" }, { status: 403 });

  let form: FormData;
  try { form = await req.formData(); } catch { return Response.json({ error: "bad_request" }, { status: 400 }); }
  let p: Payload;
  try { p = JSON.parse(String(form.get("payload") ?? "{}")); } catch { return Response.json({ error: "bad_request" }, { status: 400 }); }

  const name = String(p.customer_name ?? "").trim().slice(0, 120);
  const address = String(p.address ?? "").trim().slice(0, 500);
  const phone = cleanPhone(String(p.customer_phone ?? ""));
  const phone2raw = String(p.additional_phone ?? "").trim();
  const phone2 = phone2raw ? cleanPhone(phone2raw) : null;
  if (!name || !address) return Response.json({ error: "fields" }, { status: 400 });
  if (!phone) return Response.json({ error: "phone" }, { status: 400 });
  if (phone2raw && !phone2) return Response.json({ error: "phone" }, { status: 400 });

  const items: ItemInput[] = [];
  for (const raw of (p.items ?? []).slice(0, 30)) {
    let image: File | null = null;
    const idx = raw.image_index;
    if (Number.isInteger(idx)) {
      const f = form.get(`image_${idx}`);
      if (f && typeof f !== "string") {
        if (validImage(f)) return Response.json({ error: "image" }, { status: 400 });
        image = f;
      }
    }
    const it = cleanItem({ product_name: raw.name, description: raw.description, variation: raw.variation, quantity: raw.quantity, price: raw.price, image });
    if (it) items.push(it);
  }
  if (items.length === 0) return Response.json({ error: "items" }, { status: 400 });

  const db = createServiceClient();
  let areaId: string | null = null;
  if (p.area_id) {
    const { data } = await db.from("areas").select("id").eq("id", p.area_id).maybeSingle();
    areaId = data?.id ?? null;
  }
  let courierId: string | null = null;
  if (p.courier_id) {
    const { data } = await db.from("couriers").select("id").eq("id", p.courier_id).eq("active", true).maybeSingle();
    if (!data) return Response.json({ error: "courier" }, { status: 400 });
    courierId = data.id;
  }
  const link = safeUrl(p.location_link ?? "");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.delivery_date ?? "")) ? String(p.delivery_date) : null;

  const res = await createOrderRecord(
    db,
    {
      customer_name: name, customer_phone: phone, additional_phone: phone2, address, area_id: areaId,
      customer_location_link: link, notes: String(p.notes ?? "").trim().slice(0, 500) || null,
      delivery_instructions: String(p.delivery_instructions ?? "").trim().slice(0, 500) || null, delivery_date: date,
    },
    items,
    courierId,
  );
  if (!res.id) return Response.json({ error: res.error ?? "save" }, { status: 500 });
  return Response.json({ id: res.id });
}
