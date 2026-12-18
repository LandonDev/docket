import { describe, expect, it } from "vitest";
import { copyKey, keepOnly, offlinePrefix, wipeOffline } from "./offline";

/** A browser's IndexedDB as far as the page uses it: what it lists and what was deleted. */
const browser = (names: string[], lists = true) => {
  const deleted: string[] = [];
  const idb = {
    ...(lists ? { databases: async () => names.map((name) => ({ name })) } : {}),
    deleteDatabase(name: string) {
      deleted.push(name);
      const req: { onsuccess?: () => void } = {};
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  } as unknown as IDBFactory;
  return { idb, deleted };
};

describe("the copy an Edit link's page keeps on the guest's device", () => {
  it("is kept under the link's own name, so no other link's page reads it", () => {
    expect(offlinePrefix("L1")).toBe("tempcode-guest:L1");
  });

  it("is wiped whole when the link is over: the document named, and any other copy this browser lists for the link, and no other link's", async () => {
    const { idb, deleted } = browser(["tempcode-guest:L1:kdocrun", "tempcode-guest:L1:file:abc", "tempcode-guest:L10:kdocrun", "tempcode-guest:L2:kdocrun", "something-else"]);
    await wipeOffline("L1", "kdocrun", idb);
    expect(deleted.sort()).toEqual(["tempcode-guest:L1:file:abc", "tempcode-guest:L1:kdocrun", "tempcode-guest:L1:sheet"]);
  });

  it("wipes the document it was told of and a sheet's unsent edits in a browser that lists nothing, and does nothing where there is no IndexedDB", async () => {
    const { idb, deleted } = browser([], false);
    await wipeOffline("L1", "kdocrun", idb);
    expect(deleted.sort()).toEqual(["tempcode-guest:L1:kdocrun", "tempcode-guest:L1:sheet"]);
    await wipeOffline("L1", undefined, idb);
    expect(deleted).toHaveLength(3);
    await expect(wipeOffline("L1", "kdocrun", undefined)).resolves.toBeUndefined();
  });

  it("is keyed by link and person under a link that asks who its guest is; a link with no rule keeps the key it always had", () => {
    expect(offlinePrefix(copyKey("L1", "guest:L1"))).toBe("tempcode-guest:L1");
    expect(offlinePrefix(copyKey("L1"))).toBe("tempcode-guest:L1");
    expect(offlinePrefix(copyKey("L1", "guest:L1.p7"))).toBe("tempcode-guest:L1.p7");
    // Two people of one link never share a copy, and a principal of another link names no one here.
    expect(copyKey("L1", "guest:L1.p8")).not.toBe(copyKey("L1", "guest:L1.p7"));
    expect(copyKey("L1", "guest:L10.p7")).toBe("L1");
    expect(copyKey("L1", "owner")).toBe("L1");
  });

  it("an old copy is dropped, not merged: another person's, and the link's plain one once a rule was set; this person's own stays", async () => {
    const { idb, deleted } = browser(["tempcode-guest:L1:kdocrun", "tempcode-guest:L1:sheet", "tempcode-guest:L1.p7:kdocrun", "tempcode-guest:L1.p7:sheet", "tempcode-guest:L1.p8:kdocrun", "tempcode-guest:L10.p7:kdocrun", "tempcode-guest:L2:kdocrun"]);
    await keepOnly("L1", "guest:L1.p7", "kdocrun", idb);
    expect(deleted.sort()).toEqual(["tempcode-guest:L1.p8:kdocrun", "tempcode-guest:L1:kdocrun", "tempcode-guest:L1:sheet"]);
    // A browser that lists nothing still drops the link's plain copies, by name.
    const blind = browser([], false);
    await keepOnly("L1", "guest:L1.p7", "kdocrun", blind.idb);
    expect(blind.deleted.sort()).toEqual(["tempcode-guest:L1:kdocrun", "tempcode-guest:L1:sheet"]);
  });

  it("a link with no rule keeps its copies as they were; one whose rule was lifted drops the people's", async () => {
    const { idb, deleted } = browser(["tempcode-guest:L1:kdocrun", "tempcode-guest:L1:sheet", "tempcode-guest:L1.p7:kdocrun"]);
    await keepOnly("L1", "guest:L1", "kdocrun", idb);
    expect(deleted).toEqual(["tempcode-guest:L1.p7:kdocrun"]);
    const plain = browser(["tempcode-guest:L1:kdocrun"]);
    await keepOnly("L1", "guest:L1", "kdocrun", plain.idb);
    expect(plain.deleted).toEqual([]);
  });

  it("is wiped for every person when the link is over or the person was removed, in a browser that lists nothing too", async () => {
    const { idb, deleted } = browser(["tempcode-guest:L1:kdocrun", "tempcode-guest:L1.p7:kdocrun", "tempcode-guest:L1.p8:sheet", "tempcode-guest:L10.p7:kdocrun"]);
    await wipeOffline("L1", "kdocrun", idb, "guest:L1.p7");
    expect(deleted.sort()).toEqual(["tempcode-guest:L1.p7:kdocrun", "tempcode-guest:L1.p7:sheet", "tempcode-guest:L1.p8:sheet", "tempcode-guest:L1:kdocrun", "tempcode-guest:L1:sheet"]);
    const blind = browser([], false);
    await wipeOffline("L1", "kdocrun", blind.idb, "guest:L1.p7");
    expect(blind.deleted.sort()).toEqual(["tempcode-guest:L1.p7:kdocrun", "tempcode-guest:L1.p7:sheet", "tempcode-guest:L1:kdocrun", "tempcode-guest:L1:sheet"]);
  });
});
