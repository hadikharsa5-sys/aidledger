import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { canPrintCard, cardBlockedReason, qrPayload } from "@/lib/household-code";
import { getHousehold } from "@/lib/households";
import { requireActor } from "@/lib/session";
import { PrintButton } from "./print-button";

// Printable household card (AH-11). The QR holds only the code, so a lost
// card reveals nothing about the family. A6 = one card; A4 = four to cut out.

export default function CardPage({ params, searchParams }: PageProps<"/households/[id]/card">) {
  return (
    <Suspense fallback={<p className="px-4 py-8 text-zinc-600">Loading…</p>}>
      <CardPageContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function CardPageContent({ params, searchParams }: PageProps<"/households/[id]/card">) {
  const actor = await requireActor();
  const { id } = await params;
  const { size } = await searchParams;
  const sheet = size === "a4" ? "a4" : "a6";

  const h = await getHousehold(prisma, actor, id);
  if (!h) notFound();
  const blocked = cardBlockedReason(h);
  if (blocked) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-6">
        <Link href={`/households/${h.id}`} className="text-sm text-zinc-600 hover:underline">
          ← Household
        </Link>
        <div role="alert" className="mt-3 rounded-xl bg-[#a3150c] p-4 text-white">
          <p className="text-xl font-extrabold">Can&apos;t print this card</p>
          <p className="mt-1">
            {blocked === "merged"
              ? "This household was merged into another record. Its old card already points there."
              : "This household is inactive, so it doesn't get a card."}
          </p>
        </div>
        {blocked === "merged" && h.mergedInto && (
          <Link href={`/households/${h.mergedInto.id}`} className="mt-4 block font-bold text-[#14508a] underline">
            Open the household it was merged into ({h.mergedInto.code})
          </Link>
        )}
      </main>
    );
  }
  if (!canPrintCard(actor, h)) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-6">
        <Link href={`/households/${h.id}`} className="text-sm text-zinc-600 hover:underline">
          ← Household
        </Link>
        <p className="mt-3 text-zinc-700">Only a coordinator can reprint this card.</p>
      </main>
    );
  }

  const qr = await QRCode.toString(qrPayload(h), { type: "svg", errorCorrectionLevel: "M", margin: 2 });
  const card = (
    <div className="card">
      <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} />
      <div>
        <p className="org">AidLedger · {h.organisationName}</p>
        <p className="code">{h.code}</p>
        <p className="small">
          Show this card at distributions.
          <br />
          Lost it? Tell a volunteer; we can find you by name.
        </p>
      </div>
    </div>
  );

  return (
    <main className={`print-root sheet-${sheet}`}>
      <style>{`
        .print-root { padding: 16px; }
        .cards { overflow-x: auto; }
        .card { width: 148mm; height: 105mm; border: 1px dashed #9aa3ad; border-radius: 3mm; padding: 8mm;
          display: grid; grid-template-columns: 55mm 1fr; gap: 7mm; align-items: center; background: #fff; color: #111; }
        .qr svg { width: 55mm; height: 55mm; display: block; }
        .org { font-size: 10pt; font-weight: 800; color: #14508a; text-transform: uppercase; letter-spacing: .04em; }
        .code { font-family: ui-monospace, Consolas, monospace; font-size: 24pt; font-weight: 900; margin: 3mm 0; white-space: nowrap; }
        .small { font-size: 9pt; color: #3d4651; line-height: 1.4; }
        .sheet-a4 .cards { display: grid; grid-template-columns: 105mm 105mm; width: 210mm; }
        .sheet-a4 .card { width: 105mm; height: 148.5mm; grid-template-columns: 1fr; grid-template-rows: auto 1fr;
          justify-items: center; text-align: center; gap: 5mm; padding: 12mm 8mm; border-radius: 0; }
        .sheet-a4 .qr svg { width: 60mm; height: 60mm; }
        @media print {
          @page { size: ${sheet === "a4" ? "A4 portrait" : "A6 landscape"}; margin: 0; }
          body > header, .no-print { display: none !important; }
          .print-root { padding: 0; }
          .cards { overflow: visible; }
          .card { border-color: #ccc; }
        }
      `}</style>
      <div className="no-print mx-auto mb-4 flex max-w-md flex-col gap-3">
        <Link href={`/households/${h.id}`} className="text-sm text-zinc-600 hover:underline">
          ← Household
        </Link>
        <div role="group" aria-label="Paper size" className="grid grid-cols-2 overflow-hidden rounded-lg border-2 border-[#14508a]">
          <Link href={`/households/${h.id}/card`} aria-current={sheet === "a6"} className={`py-2 text-center font-bold ${sheet === "a6" ? "bg-[#14508a] text-white" : "text-[#14508a]"}`}>
            A6 card
          </Link>
          <Link href={`/households/${h.id}/card?size=a4`} aria-current={sheet === "a4"} className={`py-2 text-center font-bold ${sheet === "a4" ? "bg-[#14508a] text-white" : "text-[#14508a]"}`}>
            A4, 4 copies
          </Link>
        </div>
        <PrintButton />
      </div>
      <div className="cards">{sheet === "a4" ? [0, 1, 2, 3].map((i) => <div key={i}>{card}</div>) : card}</div>
    </main>
  );
}
