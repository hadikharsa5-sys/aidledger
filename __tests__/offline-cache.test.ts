import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearOfflineData, loadRound, lookupSaved, markCollected, MAX_AGE_MS, refreshRound, saveRound, searchSaved } from "@/lib/offline-cache";
import type { OfflineHousehold, OfflineRound } from "@/lib/offline-round";

const household = (over: Partial<OfflineHousehold> = {}): OfflineHousehold => ({
  id: "h1",
  code: "AL-7K3MQ9",
  headName: "محمد خليل",
  nameKey: "محمد خليل",
  area: "Mina",
  size: 4,
  collected: null,
  ...over,
});

const round = (over: Partial<OfflineRound> = {}): OfflineRound => ({
  roundId: "r1",
  savedAt: new Date().toISOString(),
  households: [
    household(),
    household({
      id: "h2",
      code: "AL-PFSFRJ",
      headName: "Fatmeh Haddad",
      nameKey: "fatima haddad",
      collected: { at: "2026-12-04T08:00:00.000Z", volunteer: "Rami", point: "Table 2", proxy: null },
    }),
  ],
  ...over,
});

beforeEach(async () => {
  await clearOfflineData();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("saved round list (HK-23)", () => {
  it("keeps a round and gives it back", async () => {
    await saveRound(round());
    expect((await loadRound("r1"))?.households).toHaveLength(2);
    expect(await loadRound("other")).toBeNull();
  });

  it("drops a list older than a day", async () => {
    await saveRound(round({ savedAt: new Date(Date.now() - MAX_AGE_MS - 1000).toISOString() }));
    expect(await loadRound("r1")).toBeNull();
  });

  it("is wiped by clearOfflineData (logout, login page)", async () => {
    await saveRound(round());
    await clearOfflineData();
    expect(await loadRound("r1")).toBeNull();
  });

  it("marks a family collected after a pickup on this phone", async () => {
    await saveRound(round());
    await markCollected("r1", "AL-7K3MQ9", { point: null, proxy: { name: "Samir", relation: "son" } });
    const h = (await loadRound("r1"))?.households.find((x) => x.code === "AL-7K3MQ9");
    expect(h?.collected).toMatchObject({ volunteer: "You", proxy: { name: "Samir", relation: "son", idOrNote: null } });
  });
});

describe("refreshRound", () => {
  const respond = (status: number, body: unknown = {}, redirected = false) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: status >= 200 && status < 300, status, redirected, json: async () => body }))
    );

  it("saves the list from the server", async () => {
    respond(200, { status: 200, round: round() });
    expect((await refreshRound("r1"))?.households).toHaveLength(2);
    expect(await loadRound("r1")).not.toBeNull();
  });

  it("forgets a round that was closed", async () => {
    await saveRound(round());
    respond(422, { status: 422, error: "round_not_open" });
    expect(await refreshRound("r1")).toBeNull();
    expect(await loadRound("r1")).toBeNull();
  });

  it("keeps the saved copy with no signal", async () => {
    await saveRound(round());
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    expect(await refreshRound("r1")).not.toBeNull();
  });

  it("keeps the saved copy when sent to the login page", async () => {
    await saveRound(round());
    respond(200, "<html>", true);
    expect(await refreshRound("r1")).not.toBeNull();
  });
});

describe("checking cards against the saved list", () => {
  it("finds a card, typed any way", () => {
    expect(lookupSaved(round(), " al-7k3mq9 ")).toMatchObject({ state: "eligible", household: { code: "AL-7K3MQ9", size: 4 } });
  });

  it("says when the family already collected", () => {
    const r = lookupSaved(round(), "AL-PFSFRJ");
    expect(r).toMatchObject({ state: "collected", existing: { volunteer: "Rami", point: "Table 2", pickupId: "" } });
  });

  it("doesn't know cards that aren't on the list", () => {
    expect(lookupSaved(round(), "AL-ZZZZZZ")).toEqual({ state: "not_found" });
  });

  it("searches by name, spelled any common way, and by code", () => {
    expect(searchSaved(round(), "خليل").map((r) => r.household.code)).toEqual(["AL-7K3MQ9"]);
    expect(searchSaved(round(), "fatmeh").map((r) => r.household.code)).toEqual(["AL-PFSFRJ"]);
    expect(searchSaved(round(), "AL-PF").map((r) => r.household.code)).toEqual(["AL-PFSFRJ"]);
  });
});
