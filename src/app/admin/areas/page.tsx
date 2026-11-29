import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { getT } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";

async function addArea(fd: FormData) {
  "use server";
  await requireAdmin();
  const name_ar = String(fd.get("name_ar") ?? "").trim();
  const name_en = String(fd.get("name_en") ?? "").trim() || name_ar;
  const governorate = fd.get("governorate") === "Giza" ? "Giza" : "Cairo";
  if (!name_ar) return;
  await createServiceClient().from("areas").insert({ name_ar, name_en, governorate });
  revalidatePath("/admin/areas");
}

async function setActive(id: string, active: boolean) {
  "use server";
  await requireAdmin();
  await createServiceClient().from("areas").update({ active }).eq("id", id);
  revalidatePath("/admin/areas");
}

export default async function AreasPage() {
  await requireAdmin();
  const { t, lang } = await getT();
  const { data } = await createServiceClient().from("areas").select("id,name_ar,name_en,governorate,active").order("name_ar");
  const groups = [
    { key: "Cairo", label: t("cairo") },
    { key: "Giza", label: t("giza") },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">{t("areasTitle")}</h1>
        <p className="text-muted">{t("areasHint")}</p>
      </div>

      <form action={addArea} className="panel panel-pad grid gap-4 sm:grid-cols-[1fr_1fr_10rem_auto] sm:items-end">
        <label className="block"><span className="label">{t("areaAr")}</span><input name="name_ar" required className="input" /></label>
        <label className="block"><span className="label">{t("areaEn")}</span><input name="name_en" dir="ltr" className="input" /></label>
        <label className="block">
          <span className="label">{t("governorate")}</span>
          <select name="governorate" className="input"><option value="Cairo">{t("cairo")}</option><option value="Giza">{t("giza")}</option></select>
        </label>
        <button className="btn btn-red" type="submit">{t("addArea")}</button>
      </form>

      {groups.map((g) => (
        <section key={g.key}>
          <h2 className="mb-3 text-lg font-bold">{g.label} <span className="num text-sm font-medium text-muted">({(data ?? []).filter((a) => a.governorate === g.key).length})</span></h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(data ?? []).filter((a) => a.governorate === g.key).map((a) => (
              <li key={a.id} className={`flex items-center justify-between gap-2 rounded-2xl border border-line p-3 ${a.active ? "" : "bg-surface text-muted"}`}>
                <span className="min-w-0 truncate font-medium">{lang === "ar" ? a.name_ar : a.name_en}{!a.active && <span className="ms-2 text-xs">({t("hidden")})</span>}</span>
                <form action={setActive.bind(null, a.id, !a.active)}>
                  <button className="btn btn-soft btn-sm">{a.active ? t("hideArea") : t("showArea")}</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
