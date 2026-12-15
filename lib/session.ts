import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { isLoggedOut, LOGGED_OUT_COOKIE } from "@/auth.config";
import { loadActor } from "@/lib/credentials";
import { prisma } from "@/lib/db";
import type { Actor } from "@/lib/pickups";

/** The session, unless it started before the last logout in this browser. */
async function liveSession() {
  const session = await auth();
  if (!session) return null;
  const loggedOutAt = (await cookies()).get(LOGGED_OUT_COOKIE)?.value;
  return isLoggedOut(session.loginAt, loggedOutAt) ? null : session;
}

/**
 * The signed-in user as an Actor for the lib functions, or null. Taken from
 * the session (never from form data), with the role, organisation and active
 * flag read from the database each time (KAN-61), so a deactivated or demoted
 * user loses access at once.
 */
export async function currentActor(): Promise<Actor | null> {
  const session = await liveSession();
  return loadActor(prisma, session?.user?.id);
}

/** Like currentActor, but sends the user to /login when there is none (no session, idle timeout, deactivated). */
export async function requireActor(): Promise<Actor> {
  const actor = await currentActor();
  if (!actor) redirect("/login");
  return actor;
}

/** For the header: who is signed in, with the name and role as they are now in the database (KAN-61). */
export async function currentUser(): Promise<{ id: string; name: string; role: Actor["role"]; organisationId: string } | null> {
  const session = await liveSession();
  const id = session?.user?.id;
  if (!id) return null;
  const user = await prisma.user.findUnique({ where: { id }, select: { name: true, role: true, organisationId: true, active: true } });
  return user?.active ? { id, name: user.name, role: user.role, organisationId: user.organisationId } : null;
}
