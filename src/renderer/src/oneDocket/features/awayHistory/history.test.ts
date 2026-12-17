import { afterEach, expect, it, vi } from "vitest";
import type { EnvLink } from "../../../lib/connection/link";
import { registry } from "../../../lib/connection/registry";
import { watchHistory, type History } from "./history";

const row = {
  sessionId: "s",
  seq: 3,
  ts: 7,
  title: "Pilot",
  workspace: null,
  project: null,
  model: "",
  provider: "",
  threadType: null,
  away: { kind: "decision", text: "Stayed because tests failed" },
};
function client(env: string, host: string) {
  const hello = { environmentId: host, features: ["away.history"] };
  const request = vi.fn().mockResolvedValue({ host, rows: [row], next: null });
  let push: (event: { push: string }) => void = () => {};
  let open = () => {};
  let close = () => {};
  const link = {
    environmentId: env,
    transport: { hello },
    connected: true,
    request,
    onOpen(fn: () => void) {
      open = fn;
      return () => {};
    },
    onClose(fn: () => void) {
      close = fn;
      return () => {};
    },
    onPush(fn: typeof push) {
      push = fn;
      return () => {};
    },
  } as unknown as EnvLink;
  return { link, hello, request, emit: (type: string) => push({ push: type }), open: () => open(), close: () => close() };
}
afterEach(() => vi.restoreAllMocks());

it("joins pages across hosts by event identity and forgets stale sockets", async () => {
  const mac = client("local", "mac"),
    box = client("box", "box"),
    old = client("old", "old");
  old.hello.features = [];
  mac.request
    .mockResolvedValueOnce({ host: "mac", rows: [row], next: { sessionId: "s", seq: 3, ts: 7 } })
    .mockResolvedValueOnce({ host: "mac", rows: [row, { ...row, seq: 2 }], next: null });
  vi.spyOn(registry, "onLink").mockImplementation((fn) => {
    for (const c of [box, mac, old]) fn(c.link, "added");
    return () => {};
  });
  let snapshot!: History;
  const stop = watchHistory((value) => {
    snapshot = value;
  });
  await vi.waitFor(() => expect(snapshot.rows).toHaveLength(3));
  expect(old.request).not.toHaveBeenCalled();
  expect(snapshot.rows.map((r) => r.host)).toEqual(["box", "mac", "mac"]);
  expect(new Set(snapshot.rows.map((r) => r.key)).size).toBe(3);
  mac.close();
  expect(snapshot.rows.map((r) => r.host)).toEqual(["box"]);
  mac.open();
  await vi.waitFor(() => expect(snapshot.rows).toHaveLength(2));
  box.open();
  box.close();
  await Promise.resolve();
  expect(snapshot.rows.map((r) => r.host)).toEqual(["mac"]);
  box.hello.environmentId = "wrong";
  box.open();
  expect(snapshot.hosts.find((h) => h.environmentId === "box")?.state).toBe("denied");
  stop();
});

it("refreshes only through the previous newest notice and drops removed threads", async () => {
  const mac = client("local", "mac");
  const first = { host: "mac", rows: [row], next: { sessionId: "s", seq: 3, ts: 7 } };
  mac.request
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({ host: "mac", rows: [{ ...row, seq: 2 }], next: null })
    .mockResolvedValueOnce({ ...first, rows: [{ ...row, seq: 4 }, row] })
    .mockResolvedValueOnce({ host: "mac", rows: [], next: null });
  vi.spyOn(registry, "onLink").mockImplementation((fn) => {
    fn(mac.link, "added");
    return () => {};
  });
  let snapshot!: History;
  const stop = watchHistory((value) => {
    snapshot = value;
  });
  await vi.waitFor(() => expect(snapshot.rows).toHaveLength(2));
  mac.emit("away");
  expect(snapshot.hosts[0].state).toBe("online");
  await vi.waitFor(() => expect(snapshot.rows.map((r) => r.seq)).toEqual([4, 3, 2]));
  expect(mac.request).toHaveBeenCalledTimes(3);
  mac.emit("session-removed");
  expect(snapshot.rows).toEqual([]);
  await vi.waitFor(() => expect(snapshot.hosts[0].state).toBe("online"));
  expect(snapshot.rows).toEqual([]);
  stop();
});
