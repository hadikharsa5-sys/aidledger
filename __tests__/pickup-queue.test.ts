import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dropQueueIfEmpty, enqueuePickup, getDeviceId, listQueue, syncQueue, type QueueEntry } from "@/lib/pickup-queue";
import type { SyncResult } from "@/lib/pickup-sync";

// MR-19: the phone's queue of pickups confirmed with no signal.

const entry = (n: number, over: Partial<QueueEntry> = {}) => ({
  clientId: `client-000${n}`,
  userId: "u1",
  roundId: "r1",
  householdCode: `AL-000${n}`,
  householdName: `Family ${n}`,
  recordedAt: new Date(Date.UTC(2026, 11, 6, 9, n)).toISOString(),
  point: null,
  proxy: null,
  ...over,
});

const queueDbExists = async () => (await indexedDB.databases()).some((d) => d.name === "aidledger-pickup-queue");

describe("offline pickup queue", () => {
  beforeEach(async () => {
    await new Promise<void>((r) => {
      const req = indexedDB.deleteDatabase("aidledger-pickup-queue");
      req.onsuccess = req.onerror = () => r();
    });
    localStorage.clear();
  });

  it("keeps pickups, oldest first, and only hands a user their own", async () => {
    await enqueuePickup(entry(2));
    await enqueuePickup(entry(1));
    await enqueuePickup(entry(3, { userId: "u2" }));
    expect((await listQueue("u1")).map((e) => e.clientId)).toEqual(["client-0001", "client-0002"]);
    expect(await listQueue()).toHaveLength(3);
  });

  it("is still there after the app is closed and opened again (a new connection)", async () => {
    await enqueuePickup(entry(1));
    // Each call opens and closes its own connection, like a page reload would.
    expect(await listQueue("u1")).toHaveLength(1);
  });

  it("removes what the server recorded or kept as a conflict, and deletes the database when empty", async () => {
    await enqueuePickup(entry(1));
    await enqueuePickup(entry(2));
    const send = vi.fn(async (): Promise<SyncResult> => ({
      status: 200,
      results: [
        { clientId: "client-0001", outcome: "recorded" },
        { clientId: "client-0002", outcome: "conflict", reason: "already_collected", household: { headName: "Fatmeh" }, existing: { at: new Date(), volunteer: "Rami" } },
      ],
    }));
    const report = await syncQueue("u1", send);
    expect(report).toMatchObject({ sent: 1, failed: 0, offline: false });
    expect(report.conflicts).toEqual([expect.objectContaining({ clientId: "client-0002", householdName: "Fatmeh", reason: "already_collected" })]);
    expect(send).toHaveBeenCalledWith({
      deviceId: getDeviceId(),
      pickups: [
        { clientId: "client-0001", roundId: "r1", householdCode: "AL-0001", recordedAt: entry(1).recordedAt, point: null, proxy: null },
        { clientId: "client-0002", roundId: "r1", householdCode: "AL-0002", recordedAt: entry(2).recordedAt, point: null, proxy: null },
      ],
    });
    expect(await listQueue()).toEqual([]);
    expect(await queueDbExists()).toBe(false);
  });

  it("keeps everything when the server can't be reached", async () => {
    await enqueuePickup(entry(1));
    const report = await syncQueue("u1", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(report).toEqual({ sent: 0, conflicts: [], failed: 1, offline: true });
    expect(await listQueue("u1")).toHaveLength(1);
  });

  it("keeps a pickup the server refused to store, and counts the attempt", async () => {
    await enqueuePickup(entry(1));
    await enqueuePickup(entry(2));
    const report = await syncQueue("u1", async () => ({
      status: 200,
      results: [
        { clientId: "client-0001", outcome: "rejected", error: "server_error" },
        { clientId: "client-0002", outcome: "recorded" },
      ],
    }));
    expect(report).toMatchObject({ sent: 1, failed: 1 });
    expect(await listQueue("u1")).toEqual([expect.objectContaining({ clientId: "client-0001", attempts: 1, lastError: "server_error" })]);
  });

  it("never sends another user's pickups", async () => {
    await enqueuePickup(entry(1, { userId: "u2" }));
    const send = vi.fn();
    expect(await syncQueue("u1", send)).toEqual({ sent: 0, conflicts: [], failed: 0, offline: false });
    expect(send).not.toHaveBeenCalled();
    expect(await listQueue("u2")).toHaveLength(1);
  });

  it("never loses a pickup saved while the empty queue is being deleted", async () => {
    const emptyQueue = () =>
      new Promise<void>((r) => {
        const req = indexedDB.open("aidledger-pickup-queue", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("pickups", { keyPath: "clientId" });
        req.onsuccess = () => (req.result.close(), r());
      });
    const lost: number[] = [];
    // Start the save at each point while the empty queue is being checked and deleted.
    for (let ticks = 0; ticks < 40; ticks++) {
      await emptyQueue();
      const drop = dropQueueIfEmpty();
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      const id = `client-race-${ticks}`;
      await Promise.all([drop, enqueuePickup(entry(1, { clientId: id }))]);
      await new Promise((r) => setTimeout(r, 0));
      if (!(await listQueue("u1")).some((e) => e.clientId === id)) lost.push(ticks);
      await new Promise<void>((r) => {
        const req = indexedDB.deleteDatabase("aidledger-pickup-queue");
        req.onsuccess = req.onerror = () => r();
      });
    }
    expect(lost).toEqual([]);
  }, 60_000);

  it("deletes the empty queue only when nothing was saved meanwhile", async () => {
    await enqueuePickup(entry(1));
    const drop = dropQueueIfEmpty();
    await enqueuePickup(entry(2));
    await drop;
    expect((await listQueue("u1")).map((e) => e.clientId)).toEqual(["client-0001", "client-0002"]);
  });

  it("gives the phone one id that stays the same", () => {
    const id = getDeviceId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(getDeviceId()).toBe(id);
  });
});
