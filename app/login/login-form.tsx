"use client";

import { useActionState, useEffect } from "react";
import { clearOfflineData } from "@/lib/offline-cache";
import { inputClass, labelClass, primaryButton } from "../households/ui";
import { login } from "./actions";

export function LoginForm({ callbackUrl }: { callbackUrl: string }) {
  const [state, action, pending] = useActionState(login, undefined);

  // Phones are shared: whatever the last user kept for offline use goes when
  // the login page shows, after a logout or an idle timeout.
  useEffect(() => {
    clearOfflineData().catch(() => {});
  }, []);

  return (
    <form action={action} className="flex flex-col gap-5">
      <input type="hidden" name="callbackUrl" value={callbackUrl} />
      <label className={labelClass}>
        Email
        <input
          name="email"
          type="email"
          autoComplete="username"
          defaultValue={state?.email}
          required
          className={inputClass}
        />
      </label>
      <label className={labelClass}>
        Password
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={inputClass}
        />
      </label>
      {state?.error && (
        <p role="alert" className="rounded-md bg-danger-subtle px-4 py-3 text-sm text-danger">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className={primaryButton}
      >
        {pending ? "Logging in…" : "Log in"}
      </button>
    </form>
  );
}
