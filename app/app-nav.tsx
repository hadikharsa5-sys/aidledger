import Link from "next/link";
import { connection } from "next/server";
import { ShieldCheck } from "lucide-react";
import { prisma } from "@/lib/db";
import { countOpenCandidates } from "@/lib/duplicate-review";
import { currentUser } from "@/lib/session";
import { LogoutButton } from "./logout-button";
import { navItems } from "./nav-items";
import { BottomNav, SideNav } from "./nav-links";

const ROLE_LABELS = { ADMIN: "Admin", MANAGER: "Manager", COORDINATOR: "Coordinator", VOLUNTEER: "Volunteer" };

/** Sidebar on desktop; top bar and bottom tabs on phones. Nothing when signed out. */
export async function AppNav() {
  await connection();
  // From the database, not the session cookie: after a role change the menu
  // shows the new role, and a deactivated user sees no menu (KAN-61).
  const user = await currentUser();
  if (!user) return null;

  const items = navItems(user.role);
  const openDuplicates = await countOpenCandidates(prisma, { userId: user.id, role: user.role, organisationId: user.organisationId });

  return (
    <>
      <aside className="sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5 print:hidden md:h-screen md:w-60 md:shrink-0 md:flex-col md:items-stretch md:gap-1 md:border-r md:border-b-0 md:py-5">
        <Link href="/" className="flex items-center gap-2.5 md:mb-4 md:pl-2">
          <span className="flex size-8 items-center justify-center rounded-md bg-brand text-white">
            <ShieldCheck className="size-[18px]" aria-hidden />
          </span>
          <span className="text-lg font-semibold">AidLedger</span>
        </Link>
        <SideNav items={items} openDuplicates={openDuplicates} />
        <div className="ml-auto flex min-w-0 items-center gap-2.5 md:mt-auto md:ml-0 md:rounded-md md:bg-subtle md:p-3">
          <span
            aria-hidden
            className="hidden size-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-ink md:flex"
          >
            {user.name.charAt(0).toUpperCase()}
          </span>
          <p className="min-w-0 flex-1 text-right font-medium md:text-left">
            <span className="block truncate text-sm md:text-[15px]">{user.name}</span>
            <span className="sr-only"> · </span>
            <span className="block text-xs tracking-[0.2px] text-ink-2">{ROLE_LABELS[user.role]}</span>
          </p>
          <LogoutButton userId={user.id} />
        </div>
      </aside>
      <BottomNav items={items} />
    </>
  );
}
