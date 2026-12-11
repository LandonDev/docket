import { describe, expect, it, vi } from "vitest";
import type { EventRow } from "@server/shared/events";
import {
  TAIL_CACHE_MAX_AGE_MS,
  TAIL_CACHE_VERSION,
  TranscriptTailCache,
  trimTailRows,
  type CachedTail,
  type TailCachePersistence,
} from "./tailCache";

const row = (sessionId: string, seq: number, text = `msg ${seq}`, ephemeral = false): EventRow => ({
  sessionId,
  seq,
  ts: 1_000 + seq,
  ...(ephemeral ? { ephemeral: true } : {}),
  event: { type: "user-text", text },
});

function memoryPersistence(): TailCachePersistence & { data: Map<string, CachedTail> } {
  const data = new Map<string, CachedTail>();
  return {
    data,
    async loadAll() {
      return [...data.values()];
    },
    async put(entry) {
      data.set(entry.key, entry);
    },
    async del(key) {
      data.delete(key);
    },
    async delHost(env) {
      for (const [k, v] of [...data]) if (v.environmentId === env) data.delete(k);
    },
    async clear() {
      data.clear();
    },
  };
}

describe("trimTailRows", () => {
  it("drops ephemeral rows and trims oldest rows past maxRows while marking moreBefore", () => {
    const rows = [
      row("s1", 1, "a"),
      row("s1", 2, "b"),
      row("s1", -1, "partial", true),
      row("s1", 3, "c"),
      row("s1", 4, "d"),
    ];
    const trimmed = trimTailRows(rows, false, 2, 100_000)!;
    expect(trimmed.rows.map((r) => r.seq)).toEqual([3, 4]);
    expect(trimmed.moreBefore).toBe(true);
    expect(trimmed.bytes).toBeGreaterThan(0);
  });

  it("caps entry bytes from the newest end", () => {
    const big = "x".repeat(500);
    const rows = [row("s1", 1, big), row("s1", 2, big), row("s1", 3, big)];
    const trimmed = trimTailRows(rows, false, 50, 900)!;
    expect(trimmed.rows.map((r) => r.seq)).toEqual([3]);
    expect(trimmed.moreBefore).toBe(true);
  });

  it("returns null when there are no persisted rows", () => {
    expect(trimTailRows([row("s1", -1, "tmp", true)], false)).toBeNull();
  });
});

describe("TranscriptTailCache", () => {
  it("stores, reads synchronously, and updates LRU recency on getSync", () => {
    let t = 10_000;
    const disk = memoryPersistence();
    const cache = new TranscriptTailCache({ persistence: disk, now: () => ++t, maxEntries: 2 });
    expect(cache.put("box", "s1", [row("s1", 1), row("s1", 2)], false)).toBe(true);
    expect(cache.put("box", "s2", [row("s2", 1)], false)).toBe(true);
    // Touch s1 so s2 becomes LRU.
    expect(cache.getSync("box", "s1")?.lastSeq).toBe(2);
    expect(cache.put("box", "s3", [row("s3", 5)], true)).toBe(true);
    expect(cache.getSync("box", "s2")).toBeNull();
    expect(cache.getSync("box", "s1")?.lastSeq).toBe(2);
    expect(cache.getSync("box", "s3")?.moreBefore).toBe(true);
    expect(disk.data.has("box\0s2")).toBe(false);
  });

  it("enforces maxRamBytes by evicting oldest entries", () => {
    const cache = new TranscriptTailCache({ persistence: null, maxEntries: 10, maxRamBytes: 400 });
    const text = "a".repeat(150);
    cache.put("box", "s1", [row("s1", 1, text)], false);
    cache.put("box", "s2", [row("s2", 1, text)], false);
    cache.put("box", "s3", [row("s3", 1, text)], false);
    expect(cache.size()).toBeLessThanOrEqual(2);
    expect(cache.totalBytes()).toBeLessThanOrEqual(400);
    expect(cache.getSync("box", "s3")).not.toBeNull();
  });

  it("hydrates persisted entries from disk, drops stale or wrong-version ones, and preserves fresher RAM writes", async () => {
    const now = 1_000_000_000;
    const disk = memoryPersistence();
    const fresh: CachedTail = {
      v: TAIL_CACHE_VERSION,
      key: "box\0s1",
      environmentId: "box",
      sessionId: "s1",
      lastSeq: 10,
      lastTs: 1_010,
      moreBefore: true,
      rows: [row("s1", 10)],
      bytes: 100,
      savedAt: now - 1000,
    };
    const expired: CachedTail = { ...fresh, key: "box\0old", sessionId: "old", savedAt: now - TAIL_CACHE_MAX_AGE_MS - 1 };
    const wrongVer: CachedTail = { ...fresh, v: 99, key: "box\0bad", sessionId: "bad" };
    disk.data.set(fresh.key, fresh);
    disk.data.set(expired.key, expired);
    disk.data.set(wrongVer.key, wrongVer);

    const cache = new TranscriptTailCache({ persistence: disk, now: () => now });
    // Write a fresher seq for s2 before hydrate resolves.
    cache.put("box", "s2", [row("s2", 20)], false);
    disk.data.set("box\0s2", { ...fresh, key: "box\0s2", sessionId: "s2", lastSeq: 5 });

    await cache.hydrate();
    expect(cache.getSync("box", "s1")?.lastSeq).toBe(10);
    expect(cache.getSync("box", "s2")?.lastSeq).toBe(20);
    expect(cache.getSync("box", "old")).toBeNull();
    expect(cache.getSync("box", "bad")).toBeNull();
    expect(disk.data.has("box\0old")).toBe(false);
    expect(disk.data.has("box\0bad")).toBe(false);
  });

  it("forgets individual sessions and whole hosts from both RAM and disk", () => {
    const disk = memoryPersistence();
    const cache = new TranscriptTailCache({ persistence: disk });
    cache.put("box", "s1", [row("s1", 1)], false);
    cache.put("box", "s2", [row("s2", 1)], false);
    cache.put("local", "s3", [row("s3", 1)], false);

    cache.forgetSession("box", "s1");
    expect(cache.getSync("box", "s1")).toBeNull();
    expect(disk.data.has("box\0s1")).toBe(false);
    expect(cache.getSync("box", "s2")).not.toBeNull();

    cache.forgetHost("box");
    expect(cache.getSync("box", "s2")).toBeNull();
    expect(cache.getSync("local", "s3")).not.toBeNull();
    expect(disk.data.has("box\0s2")).toBe(false);
    expect(disk.data.has("local\0s3")).toBe(true);
  });

  it("skips redundant persistence writes when the exact same cursor is stored again", () => {
    const disk = memoryPersistence();
    const putSpy = vi.spyOn(disk, "put");
    const cache = new TranscriptTailCache({ persistence: disk });
    expect(cache.put("box", "s1", [row("s1", 1), row("s1", 2)], false)).toBe(true);
    expect(cache.put("box", "s1", [row("s1", 1), row("s1", 2)], false)).toBe(false);
    expect(putSpy).toHaveBeenCalledTimes(1);
  });
});
