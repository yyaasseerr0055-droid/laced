import { getAdmin } from "@/lib/admin";
import { createServiceClient } from "@/lib/supabase";
import { analyzeOrder } from "@/lib/quick";
import { sameOrigin } from "@/lib/orders";

export const dynamic = "force-dynamic";

const MAX_IMAGES = 6;
const MAX_TOTAL = 12 * 1024 * 1024;

/** Reads pasted text and/or images and returns an editable draft. Nothing is saved here. */
export async function POST(req: Request) {
  if (!(await getAdmin())) return Response.json({ error: "auth" }, { status: 401 });
  if (!sameOrigin(req)) return Response.json({ error: "origin" }, { status: 403 });

  let form: FormData;
  try { form = await req.formData(); } catch { return Response.json({ error: "bad_request" }, { status: 400 }); }

  const text = String(form.get("text") ?? "").slice(0, 6000);
  const files = form.getAll("images").filter((f): f is File => typeof f !== "string" && f.size > 0).slice(0, MAX_IMAGES);
  if (!text.trim() && files.length === 0) return Response.json({ error: "empty" }, { status: 400 });

  let total = 0;
  const urls: string[] = [];
  for (const f of files) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) return Response.json({ error: "image_type" }, { status: 400 });
    total += f.size;
    if (total > MAX_TOTAL) return Response.json({ error: "too_big" }, { status: 413 });
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    urls.push(`data:${f.type};base64,${btoa(bin)}`);
  }

  const { data: areas } = await createServiceClient().from("areas").select("id,name_ar,name_en,governorate").eq("active", true);
  try {
    const draft = await analyzeOrder(text, urls, areas ?? []);
    return Response.json({ draft });
  } catch (e) {
    console.error("analyze failed", e instanceof Error ? e.message : e);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
