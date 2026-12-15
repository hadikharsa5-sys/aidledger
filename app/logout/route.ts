import { cookies } from "next/headers";
import { signOut } from "@/auth";
import { LOGGED_OUT_COOKIE } from "@/auth.config";

// Only this site's own pages may log a user out.
function fromOtherSite(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return request.headers.get("sec-fetch-site") === "cross-site";
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))?.split(",")[0].trim();
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

// Any request still running at logout that comes back with a renewed session
// cookie is refused because of LOGGED_OUT_COOKIE.
export async function POST(request: Request) {
  if (fromOtherSite(request)) return new Response("Forbidden", { status: 403 });
  await signOut({ redirect: false });
  // Not httpOnly: the page reads it to tell whether a page restored by Back
  // belongs to a session that has ended. It holds nothing secret.
  (await cookies()).set(LOGGED_OUT_COOKIE, String(Date.now()), {
    sameSite: "lax",
    secure: new URL(request.url).protocol === "https:",
    path: "/",
    maxAge: 400 * 24 * 60 * 60,
  });
  return new Response(null, { status: 303, headers: { Location: "/login" } });
}
