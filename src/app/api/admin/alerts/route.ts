import { getAdmin } from "@/lib/admin";
import { createServiceClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await getAdmin())) return Response.json({ error: "no" }, { status: 401 });
  const db = createServiceClient();
  const [{ count }, { data }] = await Promise.all([
    db.from("alerts").select("id", { count: "exact", head: true }).is("read_at", null),
    db
      .from("alerts")
      .select("id,new_status,orders(order_number),couriers(name)")
      .is("read_at", null)
      .order("id", { ascending: false })
      .limit(1),
  ]);
  const a = data?.[0] as unknown as
    | { id: number; new_status: string; orders: { order_number: number } | null; couriers: { name: string } | null }
    | undefined;
  return Response.json({
    unread: count ?? 0,
    latest: a
      ? { id: a.id, order_number: a.orders?.order_number ?? 0, courier: a.couriers?.name ?? "", status: a.new_status }
      : null,
  });
}
