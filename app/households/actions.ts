"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { registerHousehold, registrationInputFromForm, type RegistrationField } from "@/lib/households";
import { requireActor } from "@/lib/session";

export type RegisterState = { error: string; field?: RegistrationField } | undefined;

export async function registerHouseholdAction(_prev: RegisterState, formData: FormData): Promise<RegisterState> {
  const actor = await requireActor();
  const result = await registerHousehold(prisma, actor, registrationInputFromForm(formData));
  switch (result.status) {
    case 201:
      revalidatePath("/households");
      redirect(`/households/${result.householdId}?registered=1`);
    case 400:
      return { error: result.message, field: result.field };
    case 403:
      return { error: "You don't have permission to register households." };
    case 422:
      return { error: "The family must agree before you can save.", field: "consent" };
  }
}
