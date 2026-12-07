// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaClient } from "@/lib/db";
import { listPickupConflicts, resolvePickupConflict, syncOfflinePickups, type QueuedPickup } from "@/lib/pickup-sync";
import { recordPickup, voidPickup, type Actor } from "@/lib/pickups";
import { makeHousehold, makeOrganisation, makeRound, makeUser } from "./helpers/factory";

// MR-19 (KAN-87): offline pickups sync through recordPickup; a pickup the
// server can't record is kept as a conflict for the coordinator, never dropped.

const TEST_DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DB)("offline pickup sync (MR-19)", () => {
  let db: PrismaClient;
  let orgId: string;
  let volunteer: Actor;
  let volunteer2: Actor;
  let coordinator: Actor;

  beforeAll(async () => {
    db = createPrismaClient(TEST_DB, { maxConnections: 10 });
    orgId = (await makeOrganisation(db)).id;
    volunteer = { userId: (await makeUser(db, orgId, "VOLUNTEER")).id, role: "VOLUNTEER", organisationId: orgId };
    volunteer2 = { userId: (await makeUser(db, orgId, "VOLUNTEER")).id, role: "VOLUNTEER", organisationId: orgId };
    coordinator = { userId: (await makeUser(db, orgId, "COORDINATOR")).id, role: "COORDINATOR", organisationId: orgId };
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  const household = () => makeHousehold(db, { organisationId: orgId, registeredById: volunteer.userId });
  const round = (opts: Partial<Parameters<typeof makeRound>[1]> = {}) => makeRound(db, { organisationId: orgId, createdById: coordinator.userId, ...opts });
  const queued = (roundId: string, householdCode: string, extra: Partial<QueuedPickup> = {}): QueuedPickup => ({
    clientId: randomUUID(),
    roundId,
    householdCode,
    recordedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    point: "Table 3",
    proxy: null,
    ...extra,
  });
  const sync = (actor: Actor, pickups: unknown[], deviceId = "phone-A") => syncOfflinePickups(db, actor, { deviceId, pickups });

  it("records an offline pickup with the time it happened on the phone and its device", async () => {
    const r = await round();
    const hh = await household();
    const item = queued(r.id, hh.code);
    expect(await sync(volunteer, [item])).toEqual({ status: 200, results: [{ clientId: item.clientId, outcome: "recorded" }] });

    const p = await db.pickup.findUniqueOrThrow({ where: { clientId: item.clientId } });
    expect(p.recordedAt.toISOString()).toBe(item.recordedAt);
    expect(p.createdAt.getTime()).toBeGreaterThan(p.recordedAt.getTime());
    expect(p).toMatchObject({ householdId: hh.id, volunteerId: volunteer.userId, deviceId: "phone-A", point: "Table 3" });
    expect(await db.auditLog.count({ where: { entityId: p.id, action: "PICKUP_RECORDED" } })).toBe(1);
  });

  it("records a pickup sent twice only once (a retry after the signal dropped)", async () => {
    const r = await round();
    const hh = await household();
    const item = queued(r.id, hh.code);
    await sync(volunteer, [item]);
    const again = await sync(volunteer, [item]);
    expect(again).toEqual({ status: 200, results: [{ clientId: item.clientId, outcome: "recorded" }] });
    // Sent at the same moment from two tabs: still one pickup.
    const item2 = queued(r.id, (await household()).code);
    await Promise.all([sync(volunteer, [item2]), sync(volunteer, [item2])]);
    expect(await db.pickup.count({ where: { clientId: { in: [item.clientId, item2.clientId] } } })).toBe(2);
    expect(await db.pickupConflict.count({ where: { clientId: { in: [item.clientId, item2.clientId] } } })).toBe(0);
  });

  it("an online Confirm whose answer was lost, then sent again from the queue, is not a conflict", async () => {
    const r = await round();
    const hh = await household();
    const clientId = randomUUID();
    expect((await recordPickup(db, volunteer, { roundId: r.id, householdCode: hh.code, clientId })).status).toBe(201);
    const res = await sync(volunteer, [queued(r.id, hh.code, { clientId })]);
    expect(res).toEqual({ status: 200, results: [{ clientId, outcome: "recorded" }] });
  });

  it("keeps a pickup for a family that collected on another phone as a conflict, and logs it", async () => {
    const r = await round();
    const hh = await household();
    const first = await recordPickup(db, volunteer2, { roundId: r.id, householdCode: hh.code, point: "Table 1" });
    if (first.status !== 201) throw new Error("setup failed");
    const item = queued(r.id, hh.code, { proxy: { name: "Ali", relation: "son", idOrNote: "ID 123" } });

    const res = await sync(volunteer, [item], "phone-B");
    if (res.status !== 200) throw new Error(JSON.stringify(res));
    expect(res.results[0]).toMatchObject({ clientId: item.clientId, outcome: "conflict", reason: "already_collected", household: { headName: hh.headName } });
    const out = res.results[0];
    expect(out.outcome === "conflict" && out.existing?.volunteer).toBeTruthy();

    const c = await db.pickupConflict.findUniqueOrThrow({ where: { clientId: item.clientId } });
    expect(c).toMatchObject({
      roundId: r.id,
      householdId: hh.id,
      volunteerId: volunteer.userId,
      deviceId: "phone-B",
      reason: "already_collected",
      existingPickupId: first.pickupId,
      proxyName: "Ali",
      resolvedAt: null,
    });
    expect(c.recordedAt.toISOString()).toBe(item.recordedAt);
    expect(await db.auditLog.count({ where: { entity: "PickupConflict", entityId: c.id, action: "PICKUP_SYNC_CONFLICT" } })).toBe(1);
    // Only one pickup counts for the family.
    expect(await db.pickup.count({ where: { roundId: r.id, householdId: hh.id, voidedAt: null } })).toBe(1);

    // Sent again: the same conflict, not a second one.
    const again = await sync(volunteer, [item], "phone-B");
    expect(again.status === 200 && again.results[0].outcome).toBe("conflict");
    expect(await db.pickupConflict.count({ where: { clientId: item.clientId } })).toBe(1);
    expect(await db.auditLog.count({ where: { entityId: c.id, action: "PICKUP_SYNC_CONFLICT" } })).toBe(1);
  });

  it("keeps pickups made before the round closed, and for unknown cards, as conflicts", async () => {
    const r = await round();
    const hh = await household();
    const item = queued(r.id, hh.code);
    const unknown = queued(r.id, "AL-NOPE-NOPE");
    await db.round.update({ where: { id: r.id }, data: { status: "CLOSED" } });
    const res = await sync(volunteer, [item, unknown]);
    expect(res.status === 200 && res.results.map((x) => x.outcome === "conflict" && x.reason)).toEqual(["round_not_open", "round_not_open"]);
    expect(await db.pickup.count({ where: { roundId: r.id } })).toBe(0);
    expect(await db.pickupConflict.count({ where: { roundId: r.id } })).toBe(2);
  });

  it("one bad pickup in a batch doesn't stop the others", async () => {
    const r = await round();
    const a = await household();
    const b = await household();
    const ok1 = queued(r.id, a.code);
    const ok2 = queued(r.id, b.code);
    const res = await sync(volunteer, [ok1, { clientId: "short", roundId: r.id }, ok2]);
    expect(res.status === 200 && res.results.map((x) => x.outcome)).toEqual(["recorded", "rejected", "recorded"]);
  });

  it("uses the server's time when the phone's clock is far ahead", async () => {
    const r = await round();
    const hh = await household();
    const item = queued(r.id, hh.code, { recordedAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString() });
    await sync(volunteer, [item]);
    const p = await db.pickup.findUniqueOrThrow({ where: { clientId: item.clientId } });
    expect(p.recordedAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("doesn't store pickups for another organisation's round; the phone keeps them", async () => {
    const otherOrg = (await makeOrganisation(db)).id;
    const otherCoord = await makeUser(db, otherOrg, "COORDINATOR");
    const theirs = await makeRound(db, { organisationId: otherOrg, createdById: otherCoord.id });
    const hh = await household();
    const item = queued(theirs.id, hh.code);
    expect(await sync(volunteer, [item])).toEqual({ status: 200, results: [{ clientId: item.clientId, outcome: "rejected", error: "round_not_found" }] });
    expect(await db.pickupConflict.count({ where: { clientId: item.clientId } })).toBe(0);
  });

  it("refuses a missing device id and oversized batches", async () => {
    expect((await sync(volunteer, [], "")).status).toBe(400);
    expect((await sync(volunteer, new Array(101).fill({}))).status).toBe(400);
  });

  describe("coordinator review", () => {
    it("lists a round's conflicts with both pickups, and a coordinator resolves one with a note", async () => {
      const r = await round();
      const hh = await household();
      const first = await recordPickup(db, volunteer2, { roundId: r.id, householdCode: hh.code });
      if (first.status !== 201) throw new Error("setup failed");
      const item = queued(r.id, hh.code, { proxy: { name: "Ali", relation: "son", idOrNote: "ID 123" } });
      await sync(volunteer, [item]);

      const list = await listPickupConflicts(db, coordinator, r.id);
      if (list.status !== 200) throw new Error(JSON.stringify(list));
      expect(list.open).toBe(1);
      expect(list.conflicts[0]).toMatchObject({
        reason: "already_collected",
        household: { code: hh.code, headName: hh.headName },
        deviceId: "phone-A",
        point: "Table 3",
        proxy: { name: "Ali", relation: "son", idOrNote: "ID 123" },
        resolved: null,
      });
      expect(list.conflicts[0].existing).not.toBeNull();

      const id = list.conflicts[0].id;
      expect((await resolvePickupConflict(db, coordinator, { conflictId: id, note: "  " })).status).toBe(400);
      expect((await resolvePickupConflict(db, volunteer, { conflictId: id, note: "ok" })).status).toBe(403);
      // The coordinator voids the first pickup and records why the conflict is closed.
      await voidPickup(db, coordinator, { pickupId: first.pickupId, reason: "The son collected at table 3; table 1 was a mis-scan" });
      expect(await resolvePickupConflict(db, coordinator, { conflictId: id, note: "Voided the table 1 pickup" })).toEqual({ status: 200 });
      expect((await resolvePickupConflict(db, coordinator, { conflictId: id, note: "again" })).status).toBe(404);
      expect(await db.auditLog.count({ where: { entityId: id, action: "PICKUP_CONFLICT_RESOLVED" } })).toBe(1);

      const after = await listPickupConflicts(db, coordinator, r.id);
      expect(after.status === 200 && after.open).toBe(0);
      expect(after.status === 200 && after.conflicts[0].resolved?.note).toBe("Voided the table 1 pickup");
    });

    it("hides the list from volunteers and other organisations", async () => {
      const r = await round();
      expect((await listPickupConflicts(db, volunteer, r.id)).status).toBe(403);
      const otherOrg = (await makeOrganisation(db)).id;
      const outsider: Actor = { userId: (await makeUser(db, otherOrg, "COORDINATOR")).id, role: "COORDINATOR", organisationId: otherOrg };
      expect((await listPickupConflicts(db, outsider, r.id)).status).toBe(404);
    });
  });
});
