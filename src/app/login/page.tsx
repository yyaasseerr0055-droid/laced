import { redirect } from "next/navigation";
import { getT } from "@/lib/i18n";
import { getAdmin } from "@/lib/admin";
import LangToggle from "@/components/LangToggle";
import Brand, { BrandMark } from "@/components/Brand";
import { Splash, InstallPrompt } from "@/components/Pwa";
import { signIn } from "./actions";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (await getAdmin()) redirect("/admin");

  const { t } = await getT();
  const { error } = await searchParams;
  const message = error === "wrong" ? t("wrongLogin") : error === "notadmin" ? t("notAdmin") : null;

  return (
    <main className="flex min-h-screen flex-col bg-canvas px-5 pb-8 pt-6 sm:px-10">
      <Splash />
      <div className="mx-auto flex w-full max-w-sm items-center justify-between">
        <Brand />
        <LangToggle />
      </div>
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-5">
        <form action={signIn} className="card card-pad settle space-y-5 !p-6">
          <div className="space-y-3">
            <BrandMark size={44} />
            <div>
              <h1 className="h-title text-2xl">{t("signInTitle")}</h1>
              <p className="mt-1 text-muted">{t("signInHint")}</p>
            </div>
          </div>
          {message && <p role="alert" className="alert alert-bad">{message}</p>}
          <label className="block">
            <span className="label">{t("email")}</span>
            <input name="email" type="email" required autoComplete="username" dir="ltr" className="input" />
          </label>
          <label className="block">
            <span className="label">{t("password")}</span>
            <input name="password" type="password" required autoComplete="current-password" dir="ltr" className="input" />
          </label>
          <button type="submit" className="btn btn-primary btn-lg btn-block">{t("signInButton")}</button>
        </form>
        <InstallPrompt labels={{ title: t("installTitle"), install: t("installButton"), iosTitle: t("iosTitle"), iosStep1: t("iosStep1"), iosStep2: t("iosStep2"), dismiss: t("dismiss") }} />
      </div>
    </main>
  );
}
