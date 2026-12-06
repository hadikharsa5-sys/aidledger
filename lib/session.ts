import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { loadActor } from "@/lib/credentials";
import { prisma } from "@/lib/db";
import type { Actor } from "@/lib/pickups";

/**
 * The signed-in user as an Actor for the lib functions, or null. Taken from
 * the session (never from form data), with the role, organisation and active
 * flag read from the database each time (KAN-61), so a deactivated or demoted
 * user loses access at once.
 */
export async function currentActor(): Promise<Actor | null> {
  const session = await auth();
  return loadActor(prisma, session?.user?.id);
}

/** Like currentActor, but sends the user to /login when there is none (no session, idle timeout, deactivated). */
export async function requireActor(): Promise<Actor> {
  const actor = await currentActor();
  if (!actor) redirect("/login");
  return actor;
}
