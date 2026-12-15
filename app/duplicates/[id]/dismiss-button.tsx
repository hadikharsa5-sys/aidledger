"use client";

import { useActionState } from "react";
import type { ReviewState } from "../actions";
import { ghostButton } from "../../households/ui";

export function DismissButton({ action }: { action: (prev: ReviewState) => Promise<ReviewState> }) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  return (
    <form action={dispatch} className="flex flex-col gap-2">
      <button type="submit" disabled={pending} className={ghostButton}>
        {pending ? "Saving…" : "Not a duplicate"}
      </button>
      {state?.error && (
        <p role="alert" className="rounded-md bg-danger-subtle px-4 py-3 text-sm font-medium text-danger">
          {state.error}
        </p>
      )}
    </form>
  );
}
