import { setLang } from "@/app/actions";
import { getT } from "@/lib/i18n";

export default async function LangToggle({ block }: { block?: boolean }) {
  const { lang, t } = await getT();
  return (
    <form action={setLang}>
      <input type="hidden" name="lang" value={lang === "ar" ? "en" : "ar"} />
      <button type="submit" className={`btn btn-outline btn-sm ${block ? "btn-block" : ""}`}>
        {t("switchLanguage")}
      </button>
    </form>
  );
}
