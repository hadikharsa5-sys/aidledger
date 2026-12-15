import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ShieldCheck } from "lucide-react";
import { currentActor } from "@/lib/session";
import { LoginForm } from "./login-form";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="flex flex-1 items-center justify-center px-5 py-12">
      <div className="w-full max-w-sm md:rounded-xl md:border md:border-line md:bg-surface md:p-8">
        <span className="mb-6 flex size-14 items-center justify-center rounded-xl bg-brand text-white">
          <ShieldCheck className="size-7" aria-hidden />
        </span>
        <h1 className="text-[28px] font-semibold leading-9">Log in to AidLedger</h1>
        <p className="mt-2 mb-6 text-ink-2">Use the account your coordinator created for you.</p>
        <Suspense>
          <Login searchParams={searchParams} />
        </Suspense>
        <p className="mt-6 text-sm text-muted">On a shared phone? You are logged out after 15 minutes without activity.</p>
      </div>
    </main>
  );
}

async function Login({ searchParams }: Pick<PageProps<"/login">, "searchParams">) {
  await connection();
  const { callbackUrl } = await searchParams;
  const target = typeof callbackUrl === "string" ? toPath(callbackUrl) : "/";
  // Checked against the database: a deactivated user's old cookie must not send
  // them back into the app (which would send them here again).
  if (await currentActor()) redirect(target);
  return <LoginForm callbackUrl={target} />;
}

// The proxy passes the full URL; keep only the path so we never redirect off-site.
function toPath(url: string) {
  try {
    const { pathname, search } = new URL(url, "http://localhost");
    return pathname + search;
  } catch {
    return "/";
  }
}
