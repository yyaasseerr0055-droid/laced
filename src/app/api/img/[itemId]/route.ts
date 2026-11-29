import { getAdmin } from "@/lib/admin";
import { createServiceClient } from "@/lib/supabase";
import { cookies } from "next/headers";
import { readSession } from "@/lib/secure";
import { COURIER_COOKIE } from "@/lib/courier";
import { IMAGE_BUCKET } from "@/lib/orders";

export const dynamic = "force-dynamic";

/** Product photos are private: only the admin, or the courier who has this order, can see them. */
export async function GET(_req: Request, ctx: RouteContext<"/api/img/[itemId]">) {
  const { itemId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(itemId)) return new Response("not found", { status: 404 });

  const db = createServiceClient();
  const { data: item } = await db.from("order_items").select("image_path,orders(courier_id)").eq("id", itemId).maybeSingle();
  const path = item?.image_path as string | null | undefined;
  if (!path) return new Response("not found", { status: 404 });

  let allowed = !!(await getAdmin());
  if (!allowed) {
    const courierId = await readSession((await cookies()).get(COURIER_COOKIE)?.value);
    const owner = (item as unknown as { orders: { courier_id: string | null } | null }).orders?.courier_id;
    if (courierId && owner && courierId === owner) {
      const { data: c } = await db.from("couriers").select("active").eq("id", courierId).maybeSingle();
      allowed = !!c?.active;
    }
  }
  if (!allowed) return new Response("not found", { status: 404 });

  const { data, error } = await db.storage.from(IMAGE_BUCKET).download(path);
  if (error || !data) return new Response("not found", { status: 404 });
  return new Response(data, {
    headers: { "content-type": data.type || "image/jpeg", "cache-control": "private, max-age=600", "x-content-type-options": "nosniff" },
  });
}
