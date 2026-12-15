"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Copy, House, ScrollText, UserPlus } from "lucide-react";
import type { NavIcon, NavItem } from "./nav-items";

const ICONS: Record<NavIcon, typeof House> = { home: House, rounds: CalendarDays, register: UserPlus, duplicates: Copy, audit: ScrollText };

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export function SideNav({ items, openDuplicates }: { items: NavItem[]; openDuplicates: number | null }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="hidden flex-col gap-1 md:flex">
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-md px-3 py-2.5 ${active ? "bg-brand-subtle font-medium text-brand" : "text-ink-2 hover:bg-subtle hover:text-ink"}`}
          >
            <Icon className="size-5 shrink-0" aria-hidden />
            <span className="flex-1">{item.label}</span>
            {item.icon === "duplicates" && !!openDuplicates && (
              <span className="rounded-full bg-warning-subtle px-2 py-0.5 text-xs font-medium text-warning">{openDuplicates}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Main"
      data-bottom-nav
      className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] print:hidden md:hidden"
    >
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex flex-1 flex-col items-center gap-1 py-2.5 text-xs font-medium ${active ? "text-brand" : "text-muted"}`}
          >
            <Icon className="size-[22px]" aria-hidden />
            {item.short}
          </Link>
        );
      })}
    </nav>
  );
}
