import { connection } from "next/server";
import { auth } from "@/auth";
import { LogoutButton } from "./logout-button";

const ROLE_LABELS = { ADMIN: "Admin", MANAGER: "Manager", COORDINATOR: "Coordinator", VOLUNTEER: "Volunteer" };

export async function UserMenu() {
  await connection();
  const session = await auth();
  if (!session) return null;

  return (
    <header className="flex items-center justify-between gap-4 border-b border-zinc-200 px-4 py-2 text-sm">
      <span>
        {session.user.name} · {ROLE_LABELS[session.user.role]}
      </span>
      <LogoutButton userId={session.user.id} />
    </header>
  );
}
