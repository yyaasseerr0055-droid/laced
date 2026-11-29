"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconHome, IconBox, IconBike, IconBell, IconPin } from "./Icons";

export type NavLabels = { dashboard: string; orders: string; couriers: string; alerts: string; areas: string };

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
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      aria-label="main"
    >
      {items.map(({ href, key, icon: Icon, ...rest }) => (
        <Link
          key={href}
          href={href}
          className="tabbar-link"
          aria-current={isActive(path, href, "exact" in rest ? rest.exact : false) ? "page" : undefined}
        >
          <span className="relative">
            <Icon />
            {key === "alerts" && unread > 0 && (
              <span className="badge absolute -top-2 -end-3 !h-4 !min-w-4 !px-1 !text-[10px]">{unread}</span>
            )}
          </span>
          {labels[key]}
        </Link>
      ))}
    </nav>
  );
}
