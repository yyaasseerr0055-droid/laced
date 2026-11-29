"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconHome, IconBox, IconBike, IconBell, IconPin, IconSpark } from "./Icons";

export type NavLabels = { dashboard: string; orders: string; couriers: string; alerts: string; areas: string; quickAdd: string };

const items = [
  { href: "/admin", key: "dashboard", icon: IconHome, exact: true },
  { href: "/admin/orders", key: "orders", icon: IconBox },
  { href: "/admin/couriers", key: "couriers", icon: IconBike },
  { href: "/admin/alerts", key: "alerts", icon: IconBell },
  { href: "/admin/areas", key: "areas", icon: IconPin },
] as const;

function isActive(path: string, href: string, exact?: boolean) {
  return exact ? path === href : path === href || path.startsWith(href + "/");
}

export function SideNav({ labels, unread }: { labels: NavLabels; unread: number }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-1" aria-label="main">
      <Link href="/admin/quick" className="btn btn-accent mb-3 w-full">
        <IconSpark />{labels.quickAdd}
      </Link>
      {items.map(({ href, key, icon: Icon, ...rest }) => (
        <Link
          key={href}
          href={href}
          className="navlink"
          aria-current={isActive(path, href, "exact" in rest ? rest.exact : false) ? "page" : undefined}
        >
          <Icon />
          <span className="flex-1">{labels[key]}</span>
          {key === "alerts" && unread > 0 && <span className="badge" data-alert-badge>{unread}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function TabBar({ labels, unread }: { labels: NavLabels; unread: number }) {
  const path = usePathname();
  const tab = (href: string, key: "dashboard" | "orders" | "couriers" | "alerts", Icon: typeof IconHome, exact?: boolean) => (
    <Link key={href} href={href} className="tabbar-link" aria-current={isActive(path, href, exact) ? "page" : undefined}>
      <span className="relative">
        <Icon />
        {key === "alerts" && unread > 0 && (
          <span className="badge absolute -top-2 -end-3 !h-4 !min-w-4 !px-1 !text-[10px]" data-alert-badge>{unread}</span>
        )}
      </span>
      {labels[key]}
    </Link>
  );
  return (
    <nav className="tabbar lg:hidden" aria-label="main">
      {tab("/admin", "dashboard", IconHome, true)}
      {tab("/admin/orders", "orders", IconBox)}
      <Link href="/admin/quick" className="tabbar-link" aria-label={labels.quickAdd}>
        <span className="fab"><IconSpark className="!h-6 !w-6" /></span>
      </Link>
      {tab("/admin/couriers", "couriers", IconBike)}
      {tab("/admin/alerts", "alerts", IconBell)}
    </nav>
  );
}
