import { redirect } from "next/navigation";
import { getT } from "@/lib/i18n";
import { getAdmin } from "@/lib/admin";
import LangToggle from "@/components/LangToggle";
import Brand from "@/components/Brand";
import { signIn } from "./actions";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (await getAdmin()) redirect("/admin");

  const { t } = await getT();
  const { error } = await searchParams;
  const message = error === "wrong" ? t("wrongLogin") : error === "notadmin" ? t("notAdmin") : null;

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-foreground p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-3">
          <span className="relative grid h-10 w-10 place-items-center rounded-xl bg-white text-foreground">
            <span className="text-xl font-extrabold leading-none">L</span>
            <span className="absolute -end-1 -top-1 h-3 w-3 rounded-full border-2 border-foreground bg-accent" />
          </span>
          <span className="text-lg font-extrabold">Laced</span>
        </div>
        <div aria-hidden className="relative">
          <p className="order-no select-none text-[11rem] text-white/10">1001</p>
          <div className="absolute inset-x-0 bottom-0 border-t-2 border-dashed border-white/25" />
        </div>
        <p className="max-w-xs text-sm text-white/60">{t("appSub")}</p>
      </section>

      <section className="flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between lg:justify-end">
          <div className="lg:hidden"><Brand /></div>
          <LangToggle />
        </div>
        <div className="flex flex-1 items-center">
          <form action={signIn} className="mx-auto w-full max-w-sm space-y-5 settle">
            <div>
              <h1 className="text-3xl font-extrabold tracking-tight">{t("signInTitle")}</h1>
              <p className="mt-1 text-muted">{t("signInHint")}</p>
            </div>

            {message && (
              <p role="alert" className="rounded-xl border-[1.5px] border-accent bg-accent-soft px-4 py-3 text-sm font-medium text-accent">
                {message}
              </p>
            )}

            <label className="block">
              <span className="label">{t("email")}</span>
              <input name="email" type="email" required autoComplete="username" dir="ltr" className="input" />
            </label>
            <label className="block">
              <span className="label">{t("password")}</span>
              <input name="password" type="password" required autoComplete="current-password" dir="ltr" className="input" />
            </label>
            <button type="submit" className="btn btn-ink btn-block">{t("signInButton")}</button>
          </form>
        </div>
      </section>
    </main>
  );
}
