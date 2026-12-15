"use client";

import { LogOut } from "lucide-react";
import { listQueue } from "@/lib/pickup-queue";
import { logout } from "./login/actions";

// MR-19: pickups confirmed with no signal wait on the phone until they are sent.
// Logging out doesn't delete them (they are sent the next time this user logs
// in here with signal), but the volunteer should know they haven't gone yet.

export function LogoutButton({ userId }: { userId: string }) {
  return (
    <form
      action={logout}
      onSubmit={async (e) => {
        e.preventDefault();
        const waiting = await listQueue(userId).catch(() => []);
        if (
          waiting.length > 0 &&
          !window.confirm(
            `${waiting.length} ${waiting.length === 1 ? "pickup hasn't" : "pickups haven't"} been sent yet. They stay on this phone and are sent the next time you log in here with signal. Log out anyway?`
          )
        ) {
          return;
        }
        await logout();
      }}
    >
      <button type="submit" aria-label="Log out" title="Log out" className="rounded-md p-2 text-ink-2 hover:bg-line hover:text-ink">
        <LogOut className="size-[18px]" aria-hidden />
      </button>
    </form>
  );
}
