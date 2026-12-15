"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { previewDuplicates, registerHousehold, registrationInputFromForm, type DuplicateWarning, type RegistrationField } from "@/lib/households";
import { requireActor } from "@/lib/session";

export type RegisterState = { error?: string; field?: RegistrationField; duplicates?: DuplicateWarning[] } | undefined;

export async function registerHouseholdAction(_prev: RegisterState, formData: FormData): Promise<RegisterState> {
  const actor = await requireActor();
  const input = registrationInputFromForm(formData);

  // AH-13: warn before saving. The volunteer can still save ("Save anyway"),
  // which sends the form again with duplicateChecked=yes.
  if (formData.get("duplicateChecked") !== "yes" && input.consent.given) {
    const preview = await previewDuplicates(prisma, actor, input);
    if (preview.status === 200 && preview.matches.length > 0) return { duplicates: preview.matches };
  }

  const result = await registerHousehold(prisma, actor, input);
  switch (result.status) {
    case 201:
      revalidatePath("/households");
      redirect(`/households/${result.householdId}?registered=1${result.possibleDuplicates > 0 ? "&review=1" : ""}`);
    case 400:
      return { error: result.message, field: result.field };
    case 403:
      return { error: "You don't have permission to register households." };
    case 422:
      return { error: "The family must agree before you can save.", field: "consent" };
  }
}
