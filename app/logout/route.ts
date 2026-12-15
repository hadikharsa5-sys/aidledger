import { cookies } from "next/headers";
import { signOut } from "@/auth";
import { LOGGED_OUT_COOKIE } from "@/auth.config";

// A plain form post, not a server action, so the browser leaves the page and
// its running requests. Any of them that still comes back with a renewed
// session cookie is refused because of LOGGED_OUT_COOKIE.
export async function POST(request: Request) {
  await signOut({ redirect: false });
  (await cookies()).set(LOGGED_OUT_COOKIE, String(Date.now()), {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(request.url).protocol === "https:",
    path: "/",
    maxAge: 400 * 24 * 60 * 60,
  });
  return new Response(null, { status: 303, headers: { Location: "/login" } });
}
