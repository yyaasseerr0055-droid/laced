import { requireAdmin } from "@/lib/admin";
import { getT, STATUSES, type Key } from "@/lib/i18n";
import { createServiceClient } from "@/lib/supabase";
import { signOut } from "@/app/actions";
import LangToggle from "@/components/LangToggle";
import Brand from "@/components/Brand";
import AlertWatcher from "@/components/AlertWatcher";
import { SideNav, TabBar } from "@/components/AdminNav";
import { Splash } from "@/components/Pwa";

async function unreadCount() {
  try {
    const { count } = await createServiceClient()
      .from("alerts")
      .select("id", { count: "exact", head: true })
      .is("read_at", null);
    return count ?? 0;
  } catch {
    return 0;
  }
}

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requireAdmin();
  const { t } = await getT();
  const unread = await unreadCount();
  const labels = {
    dashboard: t("navDashboard"),
    orders: t("navOrders"),
    couriers: t("navCouriers"),
    alerts: t("navAlerts"),
    areas: t("navAreas"),
    quickAdd: t("quickAdd"),
  };
  const statusLabels = Object.fromEntries(STATUSES.map((s) => [s, t(`status_${s}` as Key)]));

  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-[264px_1fr]">
      <Splash />
      <aside className="sticky top-0 hidden h-screen flex-col justify-between border-e border-line bg-white p-5 lg:flex">
        <div className="space-y-8">
          <Brand sub={t("appSub")} />
          <SideNav labels={labels} unread={unread} />
        </div>
        <div className="space-y-2">
          <LangToggle block />
          <form action={signOut}>
            <button type="submit" className="btn btn-ghost btn-sm btn-block">{t("signOut")}</button>
          </form>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-white/90 px-4 pb-3 pt-[calc(0.75rem+var(--safe-top))] backdrop-blur lg:hidden">
          <Brand />
          <div className="flex items-center gap-2">
            <LangToggle />
            <form action={signOut}>
              <button type="submit" className="btn btn-soft btn-sm">{t("signOut")}</button>
            </form>
          </div>
        </header>
        <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pb-12 lg:pt-10">{children}</main>
      </div>

      <TabBar labels={labels} unread={unread} />
      <AlertWatcher initialUnread={unread} statusLabels={statusLabels} title={t("newUpdate")} verb={t("to")} />
    </div>
  );
}
