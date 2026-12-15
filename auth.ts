import { cookies } from "next/headers";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig, LOGGED_OUT_COOKIE } from "@/auth.config";
import { verifyCredentials } from "@/lib/credentials";
import { prisma } from "@/lib/db";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  events: {
    // A new login: the last logout no longer applies.
    async signIn() {
      (await cookies()).delete(LOGGED_OUT_COOKIE);
    },
  },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: (credentials) => verifyCredentials(prisma, credentials.email, credentials.password),
    }),
  ],
});
