import { Suspense } from "react";
import { CONSENT_TEXT, CURRENT_CONSENT_VERSION } from "@/lib/consent";
import { prisma } from "@/lib/db";
import { listKnownAreas } from "@/lib/households";
import { authorize } from "@/lib/permissions";
import { requireActor } from "@/lib/session";
import { registerHouseholdAction } from "../actions";
import { RegistrationForm } from "../registration-form";
import { PageHeader } from "../ui";

export default function NewHouseholdPage() {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-md px-4 py-8 text-zinc-600">Loading…</p>}>
      <NewHouseholdPageContent />
    </Suspense>
  );
}

async function NewHouseholdPageContent() {
  const actor = await requireActor();
  if (authorize(actor, "household.register")) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-6">
        <PageHeader title="New household" />
        <p className="text-zinc-700">You don&apos;t have permission to register households.</p>
      </main>
    );
  }
  const areas = await listKnownAreas(prisma, actor);
  const text = CONSENT_TEXT[CURRENT_CONSENT_VERSION];

  return (
    <main className="mx-auto w-full max-w-md px-4 py-6">
      <PageHeader title="New household" subtitle="Registration needs a connection" />
      <RegistrationForm
        action={registerHouseholdAction}
        areas={areas}
        consent={{ version: CURRENT_CONSENT_VERSION, en: text.en, ar: text.ar }}
      />
    </main>
  );
}
