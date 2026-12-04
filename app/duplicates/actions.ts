"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { dismissCandidate, mergeCandidate, type BothCollected } from "@/lib/duplicate-review";
import { requireActor } from "@/lib/session";

export type ReviewState = { error: string; blocked?: BothCollected[] } | undefined;

const messages: Record<string, string> = {
  forbidden: "Only coordinators and managers can review duplicates.",
  not_found: "This pair doesn't exist.",
  already_reviewed: "Someone already decided on this pair.",
  household_not_active: "One of the two households is no longer active.",
  survivor_not_in_pair: "Choose one of the two households.",
};

export async function dismissAction(candidateId: string): Promise<ReviewState> {
  const result = await dismissCandidate(prisma, await requireActor(), candidateId);
  if (result.status !== 200) return { error: messages[result.error] };
  revalidatePath("/duplicates");
  redirect("/duplicates?done=dismissed");
}

export async function mergeAction(candidateId: string, _prev: ReviewState, formData: FormData): Promise<ReviewState> {
  const survivorId = String(formData.get("survivorId") ?? "");
  const result = await mergeCandidate(prisma, await requireActor(), candidateId, survivorId);
  if (result.status === 409 && result.error === "both_collected") {
    return { error: "Both records collected in the same round.", blocked: result.rounds };
  }
  if (result.status !== 200) return { error: messages[result.error] };
  revalidatePath("/duplicates");
  redirect(`/duplicates/${candidateId}`);
}
