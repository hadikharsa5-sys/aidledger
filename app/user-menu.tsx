import { connection } from "next/server";
import { currentUser } from "@/lib/session";
import { LogoutButton } from "./logout-button";

const ROLE_LABELS = { ADMIN: "Admin", MANAGER: "Manager", COORDINATOR: "Coordinator", VOLUNTEER: "Volunteer" };

export async function UserMenu() {
  await connection();
  // From the database, not the session cookie: after a role change the header
  // shows the new role, and a deactivated user sees no menu (KAN-61).
  const user = await currentUser();
  if (!user) return null;

  return (
    <header className="flex items-center justify-between gap-4 border-b border-zinc-200 px-4 py-2 text-sm">
      <span>
        {user.name} · {ROLE_LABELS[user.role]}
      </span>
      <LogoutButton userId={user.id} />
    </header>
  );
}
