-- MR-19 (KAN-87): offline pickups. Pickup.clientId makes a re-sent pickup record once;
-- PickupConflict keeps offline pickups the server couldn't record, for the coordinator.

-- AlterTable
ALTER TABLE "Pickup" ADD COLUMN     "clientId" TEXT,
ADD COLUMN     "deviceId" TEXT;

-- CreateTable
CREATE TABLE "PickupConflict" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "householdCode" TEXT NOT NULL,
    "householdId" TEXT,
    "volunteerId" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "point" TEXT,
    "proxyName" TEXT,
    "proxyRelation" TEXT,
    "proxyIdOrNote" TEXT,
    "reason" TEXT NOT NULL,
    "existingPickupId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolutionNote" TEXT,

    CONSTRAINT "PickupConflict_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PickupConflict_clientId_key" ON "PickupConflict"("clientId");

-- CreateIndex
CREATE INDEX "PickupConflict_roundId_resolvedAt_idx" ON "PickupConflict"("roundId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Pickup_clientId_key" ON "Pickup"("clientId");

-- AddForeignKey
ALTER TABLE "PickupConflict" ADD CONSTRAINT "PickupConflict_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "Round"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupConflict" ADD CONSTRAINT "PickupConflict_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "Household"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupConflict" ADD CONSTRAINT "PickupConflict_volunteerId_fkey" FOREIGN KEY ("volunteerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PickupConflict" ADD CONSTRAINT "PickupConflict_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

