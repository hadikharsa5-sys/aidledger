"use client";

import { useEffect } from "react";
import { LogOut } from "lucide-react";
import { isLoggedOut, LOGGED_OUT_COOKIE } from "@/auth.config";
import { listQueue } from "@/lib/pickup-queue";

// MR-19: pickups confirmed with no signal wait on the phone until they are sent.
// Logging out doesn't delete them (they are sent the next time this user logs
// in here with signal), but the volunteer should know they haven't gone yet.

const NO_SIGNAL =
  "No signal, so you can't log out right now. Try again when the signal is back. If you leave the phone, you are logged out after 15 minutes without use.";

function loggedOutAt() {
  return document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${LOGGED_OUT_COOKIE}=`))
    ?.split("=")[1];
}

// Back can bring a page out of the browser's back/forward cache without
// asking the server. Reload it if its session has ended, so the proxy sends
// the user to /login. With no signal, keep the page.
async function onPageShow(e: PageTransitionEvent) {
  if (!e.persisted) return;
  try {
    const session = await (await fetch("/api/auth/session", { cache: "no-store" })).json();
    if (!session?.user || isLoggedOut(session.loginAt, loggedOutAt())) window.location.reload();
  } catch {}
}

export function LogoutButton({ userId }: { userId: string }) {
  useEffect(() => {
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  return (
    // The form also works before the page's JavaScript has loaded.
    <form
      method="post"
      action="/logout"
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
        try {
          await fetch("/logout", { method: "POST" });
        } catch {
          window.alert(NO_SIGNAL);
          return;
        }
        // A new page load, so nothing from the signed-in pages stays in memory.
        window.location.replace("/login");
      }}
    >
      <button type="submit" aria-label="Log out" title="Log out" className="rounded-md p-2 text-ink-2 hover:bg-line hover:text-ink">
        <LogOut className="size-[18px]" aria-hidden />
      </button>
    </form>
  );
}
