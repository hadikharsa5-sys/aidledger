import type { NextAuthConfig } from "next-auth";

// Volunteers share phones, so a session ends after this much inactivity.
// The proxy re-issues the session cookie on every request, so the clock
// restarts whenever the user does something.
export const SESSION_IDLE_SECONDS = 15 * 60;

const PUBLIC_PATHS = ["/login", "/logout"];

// Set at logout to the time of the logout. A request that was already on its
// way can still bring back a renewed session cookie after the logout; any
// session that started before this time is refused.
export const LOGGED_OUT_COOKIE = "aidledger.logged-out";

export function isLoggedOut(loginAt: unknown, loggedOutAt: string | undefined): boolean {
  if (!loggedOutAt) return false;
  return typeof loginAt !== "number" || loginAt <= Number(loggedOutAt);
}

export const authConfig = {
  pages: { signIn: "/login" },
  session: { strategy: "jwt", maxAge: SESSION_IDLE_SECONDS },
  trustHost: true,
  providers: [],
  callbacks: {
    authorized({ auth, request }) {
      if (PUBLIC_PATHS.includes(request.nextUrl.pathname)) return true;
      return !!auth?.user && !isLoggedOut(auth.loginAt, request.cookies.get(LOGGED_OUT_COOKIE)?.value);
    },
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.role = user.role;
        token.organisationId = user.organisationId;
        token.loginAt = Date.now();
      }
      return token;
    },
    session({ session, token }) {
      session.user.id = token.sub!;
      session.user.role = token.role;
      session.user.organisationId = token.organisationId;
      session.loginAt = token.loginAt;
      return session;
    },
  },
} satisfies NextAuthConfig;

// "/rounds" yes; "//evil.com" and "/\\evil.com" no (browsers treat both as another site).
export function isLocalPath(url: unknown): url is string {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\");
}
