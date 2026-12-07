import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { can } from "@/lib/permissions";
import { getRound } from "@/lib/rounds";
import { requireActor } from "@/lib/session";
import { PickupStation } from "./pickup-station";
import { ForgetSavedRound } from "./saved-round";

// Distribution day screen (MR-13, MR-14): scan a card or search, see the
// result, confirm the hand-over. The page reads the session and the database at
// request time, so with Cache Components it streams in behind a Suspense boundary.
export default function ScanPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<p className="mx-auto w-full max-w-md px-4 py-8 text-zinc-600">Loading…</p>}>
      <ScanPageContent params={params} />
    </Suspense>
  );
}

async function ScanPageContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor();
  const round = await getRound(prisma, actor, id);
  if (!round) notFound();

  if (round.status !== "OPEN") {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-8">
        <Link href={`/rounds/${id}`} className="text-sm text-zinc-600 hover:underline">
          ← {round.name}
        </Link>
        <div className="mt-4 rounded-lg border-2 border-orange-800 bg-orange-50 p-5 text-orange-950">
          <p className="text-2xl font-bold">! Round is not open</p>
          <p className="mt-1 text-lg">Ask the coordinator to open it.</p>
        </div>
        <ForgetSavedRound roundId={id} />
      </main>
    );
  }

  // Unreadable rules: nobody can be checked, so no scanning until a coordinator fixes them.
  if (!round.eligibility) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-8">
        <Link href={`/rounds/${id}`} className="text-sm text-zinc-600 hover:underline">
          ← {round.name}
        </Link>
        <div className="mt-4 rounded-lg border-2 border-red-800 bg-red-50 p-5 text-red-950">
          <p className="text-2xl font-bold">✕ Round rules can&apos;t be read</p>
          <p className="mt-1 text-lg">Pickups can&apos;t be checked. Ask the coordinator.</p>
        </div>
      </main>
    );
  }

  return (
    <PickupStation
      round={{
        id: round.id,
        name: round.name,
        items: round.items.map((i) => ({ name: i.name, quantity: i.quantityPerHousehold })),
        eligibility: round.eligibility,
      }}
      initialCollected={round.pickupCount}
      canVoid={can(actor.role, "pickup.void")}
      userId={actor.userId}
    />
  );
}
