import { describe, expect, it, vi } from "vitest";
import type { EnvLink } from "./link";
import { RELAY_HOST_QUERY as SHARED_HOST_QUERY } from "@server/shared/contract-relay";
import { ConnectionRegistry, RELAY_HOST_QUERY, localEnvironment, savedEnvironment, webEnvironment, type LinkEvent } from "./registry";
import { markUsable } from "../tcserver/openPhase";
import { FakeClock, FakeTransport, HELLO, flush } from "./testing";

const SIGNED_IN = (async () => new Response(JSON.stringify({ environmentId: "env_box", key: { id: "k" } }))) as typeof fetch;

function harness(fetch: typeof globalThis.fetch = SIGNED_IN) {
  const clock = new FakeClock();
  const transports: FakeTransport[] = [];
  const registry = new ConnectionRegistry({
    clock,
    fetch,
    transport: (url, profile) => {
      const t = new FakeTransport(url, profile);
      transports.push(t);
      return t.asTransport();
    },
  });
  const events: [string, LinkEvent][] = [];
  registry.onLink((link, event) => events.push([link.environmentId, event]));
  return { clock, transports, registry, events };
}

const SAVED = savedEnvironment({ id: "env_box", name: "box", routes: [{ url: "wss://box.example/ws", kind: "tunnel" }] });

describe("ConnectionRegistry", () => {
  it("adding environment zero connects to the loopback port with the page's profile and hands the stores a link", async () => {
    const h = harness();
    const link = h.registry.add(localEnvironment(4000));
    expect(h.events).toEqual([["local", "added"]]);
    expect(h.registry.statusOf("local").transport).toBe("connecting");
    await flush();
    expect(h.transports[0].url).toBe("ws://127.0.0.1:4000");
    expect(h.transports[0].profile).toBe("local");
    h.transports[0].answerHello({ ...HELLO, environmentId: "env_mac" });
    await flush();
    expect(link.connected).toBe(true);
    expect(h.registry.statusOf("local")).toMatchObject({ transport: "open", lastHello: { environmentId: "env_mac" } });
    expect(h.registry.primary()).toBe(link);
    expect(h.registry.linkOf("local")).toBe(link);
    expect(() => h.registry.linkOf("nope")).toThrow("unknown environment");
  });

  it("an involuntary disconnect keeps the registration, the link and the stores' data", async () => {
    const h = harness();
    const link = h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    let closes = 0;
    link.onClose(() => closes++);
    h.transports[0].drop();
    await flush();
    expect(h.registry.has("local")).toBe(true);
    expect(h.registry.link("local")).toBe(link);
    expect(link.connected).toBe(false);
    expect(closes).toBe(1);
    expect(h.events).toEqual([["local", "added"]]); // no "removed": nothing to clear
    expect(h.registry.statusOf("local").transport).toBe("reconnecting");
    await h.clock.advance(1000);
    h.transports[1].answerHello();
    await flush();
    expect(link.connected).toBe(true);
  });

  it("explicit removal stops the supervisor and tells the stores to clear", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.registry.remove("local");
    expect(h.transports[0].state).toBe("closed");
    expect(h.events).toEqual([
      ["local", "added"],
      ["local", "removed"],
    ]);
    expect(h.registry.has("local")).toBe(false);
    expect(h.registry.statuses().has("local")).toBe(false);
    expect(h.clock.pending).toEqual([]);
  });

  it("a late onLink subscriber hears every existing link at once", () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    h.registry.add(SAVED);
    const seen: string[] = [];
    h.registry.onLink((link: EnvLink, event) => seen.push(`${link.environmentId}:${event}`));
    expect(seen).toEqual(["local:added", "env_box:added"]);
    expect(h.registry.environmentsSnapshot().map((e) => e.id)).toEqual(["local", "env_box"]);
  });

  it("a key route asks the primary link for a ticket and opens the route with it", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.registry.add(SAVED);
    await flush();
    expect(h.transports[0].requests.map((r) => [r.method, r.params])).toEqual([
      ["remote.environments.ticket", { id: "env_box", url: "wss://box.example/ws", waitedMs: expect.any(Number) }],
    ]);
    h.transports[0].requests[0].resolve({ ticket: "tk_1", expiresIn: 30000 });
    await flush();
    expect(h.transports[1].url).toBe("wss://box.example/ws?ticket=tk_1");
    expect(h.transports[1].profile).toBe("remote");
    h.transports[1].answerHello({ ...HELLO, environmentId: "env_box" });
    await flush();
    expect(h.registry.statusOf("env_box").transport).toBe("open");
  });

  it("a far computer mints the box's ticket and opens a relayed lane under its own id, with no spare (C4)", async () => {
    const h = harness();
    h.registry.setVisible(true);
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.registry.add({ ...SAVED, id: "env_mini", name: "Mac mini", via: "env_box" });
    await flush();
    expect(h.transports[0].requests.map((r) => [r.method, r.params])).toEqual([
      ["remote.environments.ticket", { id: "env_box", url: "wss://box.example/ws", waitedMs: expect.any(Number) }],
    ]);
    h.transports[0].requests[0].resolve({ ticket: "tk_1", expiresIn: 30000 });
    await flush();
    expect(h.transports[1].url).toBe(`wss://box.example/ws?ticket=tk_1&${RELAY_HOST_QUERY}=env_mini`);
    h.transports[1].answerHello({ ...HELLO, environmentId: "env_mini" });
    await flush();
    expect(h.registry.statusOf("env_mini").transport).toBe("open");
    // The box's own socket keeps the spare; a lane's would be a ticket for the box's socket.
    expect(h.transports[1].pendingMethods()).toEqual([]);
    expect(RELAY_HOST_QUERY).toBe(SHARED_HOST_QUERY);
  });

  it("a far computer's lane sends no heartbeat; when the box's own socket goes, each open lane is asked once (finding 9)", async () => {
    const h = harness();
    h.registry.setVisible(true);
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.registry.add(SAVED);
    h.registry.add({ ...SAVED, id: "env_mini", name: "Mac mini", via: "env_box" });
    await flush();
    for (const r of h.transports[0].requests) r.resolve({ ticket: `tk_${r.params && (r.params as { url: string }).url}`, expiresIn: 30000 });
    await flush();
    const box = h.transports.find((t) => !t.url.includes(RELAY_HOST_QUERY) && t !== h.transports[0])!;
    const mini = h.transports.find((t) => t.url.includes(`${RELAY_HOST_QUERY}=env_mini`))!;
    box.answerHello({ ...HELLO, environmentId: "env_box" });
    mini.answerHello({ ...HELLO, environmentId: "env_mini" });
    await flush();
    expect(h.registry.statusOf("env_mini").transport).toBe("open");
    // Quiet on screen past HEARTBEAT_MS: the box is asked, the lane is not.
    await h.clock.advance(12_000);
    expect(box.requests.map((r) => r.method)).toContain("away.get");
    expect(mini.requests.map((r) => r.method)).not.toContain("away.get");
    box.drop();
    await flush();
    expect(mini.requests.map((r) => r.method)).toEqual(["workspace.list"]);
  });

  it("a new build behind the box asks again what its lanes were refused as not relayed", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.registry.add(SAVED);
    const lane = h.registry.add({ ...SAVED, id: "env_mini", name: "Mac mini", via: "env_box" });
    const forget = vi.spyOn(lane, "forgetUnrelayed");
    await flush();
    for (const r of h.transports[0].requests) r.resolve({ ticket: "tk", expiresIn: 30000 });
    await flush();
    const box = h.transports.find((t) => !t.url.includes(RELAY_HOST_QUERY) && t !== h.transports[0])!;
    const build = { release: 511, version: "1.0.511", sha: "a", platform: "linux" };
    box.answerHello({ ...HELLO, environmentId: "env_box", build });
    await flush();
    expect(forget).not.toHaveBeenCalled();
    box.drop();
    await h.clock.advance(1_000);
    await flush();
    for (const r of h.transports[0].requests) r.resolve({ ticket: "tk", expiresIn: 30000 });
    await flush();
    h.transports.at(-1)!.answerHello({ ...HELLO, environmentId: "env_box", build: { ...build, release: 512, version: "1.0.512", sha: "b" } });
    await flush();
    expect(forget).toHaveBeenCalled();
  });

  it("a visible key link keeps a spare minted over its own socket, and its redial opens with it at once", async () => {
    const h = harness();
    h.registry.setVisible(true);
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    // The local link takes no spare: it has no key.
    expect(h.transports[0].pendingMethods()).toEqual([]);
    h.registry.add(SAVED);
    await flush();
    h.transports[0].requests.shift()!.resolve({ ticket: "tk_1", expiresIn: 30 });
    await flush();
    h.transports[1].answerHello({ ...HELLO, environmentId: "env_box" });
    await flush();
    // The mint waits for the open's second phase: never one of the asks before the window is usable.
    expect(h.transports[1].pendingMethods()).toEqual([]);
    markUsable();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.transports[1].pendingMethods()).toEqual(["remote.ticket"]);
    h.transports[1].requests.shift()!.resolve({ ticket: "tk_spare", expiresIn: 30 });
    await flush();
    h.transports[1].drop();
    await h.clock.advance(1_000);
    expect(h.transports[2].url).toBe("wss://box.example/ws?ticket=tk_spare&spare=1");
    expect(h.transports[0].pendingMethods()).toEqual([]);
  });

  it("a key's dial names the thread on screen and its cursor, read at each dial, the spare's too; a relayed lane names none", async () => {
    const h = harness();
    h.registry.setVisible(true);
    let hint: { sessionId: string; afterSeq: number; afterTs?: number } | null = { sessionId: "s1", afterSeq: 7, afterTs: 70 };
    h.registry.setResumeHint((env) => (env === "env_box" || env === "env_mini" ? hint : null));
    h.registry.add(localEnvironment(4000));
    await flush();
    expect(h.transports[0].url).toBe("ws://127.0.0.1:4000");
    h.transports[0].answerHello();
    await flush();
    h.registry.add(SAVED);
    await flush();
    h.transports[0].requests.shift()!.resolve({ ticket: "tk_1", expiresIn: 30 });
    await flush();
    expect(h.transports[1].url).toBe("wss://box.example/ws?ticket=tk_1&resumeSession=s1&resumeAfter=7&resumeTs=70");
    h.transports[1].answerHello({ ...HELLO, environmentId: "env_box" });
    await flush();
    markUsable();
    await new Promise((resolve) => setTimeout(resolve, 20));
    h.transports[1].requests.shift()!.resolve({ ticket: "tk_spare", expiresIn: 30 });
    await flush();
    hint = { sessionId: "s1", afterSeq: 9 };
    h.transports[1].drop();
    await h.clock.advance(1_000);
    expect(h.transports[2].url).toBe("wss://box.example/ws?ticket=tk_spare&spare=1&resumeSession=s1&resumeAfter=9");
    h.registry.add({ ...SAVED, id: "env_mini", name: "Mac mini", via: "env_box" });
    await flush();
    h.transports[0].requests.shift()!.resolve({ ticket: "tk_2", expiresIn: 30 });
    await flush();
    expect(h.transports.at(-1)!.url).toBe(`wss://box.example/ws?ticket=tk_2&${RELAY_HOST_QUERY}=env_mini`);
  });

  it("a refused ticket leaves the environment unauthorized", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    h.registry.add(SAVED);
    await flush();
    h.transports[0].requests[0].reject(new Error("unauthorized: box rejected the key"));
    await flush();
    expect(h.registry.statusOf("env_box")).toMatchObject({ transport: "unauthorized", lastError: "unauthorized: box rejected the key" });
    expect(h.transports).toHaveLength(1);
  });

  it("a replacement key restarts an unauthorized supervisor without clearing the link or stores", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    const original = { ...SAVED, keyId: "old-id" };
    const link = h.registry.add(original);
    await flush();
    h.transports[0].requests[0].reject(new Error("unauthorized: revoked"));
    await flush();
    const stopped = h.registry.supervisor(SAVED.id);
    expect(h.registry.statusOf(SAVED.id).transport).toBe("unauthorized");
    h.registry.update({ ...original, name: "Renamed" });
    await flush();
    expect(h.transports[0].requests).toHaveLength(1);
    h.registry.update({ ...original, keyId: "new-id" });
    await flush();
    expect(h.registry.supervisor(SAVED.id)).not.toBe(stopped);
    expect(h.registry.link(SAVED.id)).toBe(link);
    expect(h.events).toEqual([["local", "added"], [SAVED.id, "added"]]);
    expect(h.transports[0].requests).toHaveLength(2);
    h.transports[0].requests[1].resolve({ ticket: "new-ticket", expiresIn: 30000 });
    await flush();
    h.transports[1].answerHello({ ...HELLO, environmentId: SAVED.id });
    await flush();
    expect(link.connected).toBe(true);
    expect(h.registry.statusOf(SAVED.id).transport).toBe("open");
  });

  it("a key change retires a pending ticket and ignores its late refusal", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    const link = h.registry.add({ ...SAVED, keyId: "old-id" });
    await flush();
    h.registry.update({ ...SAVED, keyId: "new-id" });
    await flush();
    h.transports[0].requests[1].resolve({ ticket: "new-ticket", expiresIn: 30000 });
    await flush();
    h.transports[1].answerHello({ ...HELLO, environmentId: SAVED.id });
    await flush();
    h.transports[0].requests[0].reject(new Error("unauthorized: old key"));
    await flush();
    expect(link.connected).toBe(true);
    expect(h.registry.statusOf(SAVED.id).transport).toBe("open");
  });

  it("the primary link exists before its environment is added and is the same object after", async () => {
    const h = harness();
    const early = h.registry.primary();
    expect(early.environmentId).toBe("local");
    expect(early.connected).toBe(false);
    let opened = 0;
    early.onOpen(() => opened++);
    await expect(early.request("x")).rejects.toThrow("not connected");
    expect(() => h.registry.linkOf("env_nope")).toThrow("unknown environment");
    const added = h.registry.add(localEnvironment(4000));
    expect(added).toBe(early);
    await flush();
    h.transports[0].answerHello();
    await flush();
    expect(opened).toBe(1);
    expect(early.connected).toBe(true);
    h.registry.setPrimary("web");
    expect(h.registry.primaryEnvironmentId).toBe("web");
    expect(h.registry.primary().environmentId).toBe("web");
  });

  it("statuses() is one stable map per change", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    const a = h.registry.statuses();
    expect(h.registry.statuses()).toBe(a);
    await flush();
    h.transports[0].answerHello();
    await flush();
    expect(h.registry.statuses()).not.toBe(a);
    expect(h.registry.statuses().get("local")?.transport).toBe("open");
  });

  it("builds the three environment shapes", () => {
    expect(localEnvironment(5173)).toEqual({
      id: "local",
      name: "This Mac",
      routes: [{ url: "ws://127.0.0.1:5173", kind: "loopback", credential: "implicit" }],
      credentialRef: null,
    });
    expect(webEnvironment("wss://tempcode.example/ws")).toMatchObject({
      id: "web",
      routes: [{ url: "wss://tempcode.example/ws", kind: "tunnel", credential: "cookie" }],
      credentialRef: null,
    });
    expect(SAVED).toEqual({
      id: "env_box",
      name: "box",
      routes: [{ url: "wss://box.example/ws", kind: "tunnel", credential: "key" }],
      credentialRef: "env_box",
    });
  });

  it("the web page's cookie route opens its own origin with no ticket, as the one and primary environment", async () => {
    const h = harness();
    h.registry.setPrimary("web");
    const link = h.registry.add(webEnvironment("wss://tempcode.example/ws"));
    expect(h.registry.environments().map((e) => e.id)).toEqual(["web"]);
    await flush();
    expect(h.transports[0].url).toBe("wss://tempcode.example/ws");
    expect(h.transports[0].profile).toBe("remote");
    expect(h.registry.primary()).toBe(link);
  });

  it("a cookie route asks /api/hello on its origin first: a hello without a key is signed out, no socket, no retry", async () => {
    const asked: string[] = [];
    const h = harness((async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify({ environmentId: "env_box", contract: 3 }));
    }) as typeof fetch);
    h.registry.add(webEnvironment("wss://tempcode.example/ws"));
    await flush();
    expect(asked).toEqual(["https://tempcode.example/api/hello"]);
    expect(h.transports).toHaveLength(0);
    expect(h.registry.statusOf("web")).toMatchObject({ transport: "unauthorized", lastError: "unauthorized: signed out", nextRetryAt: null });
  });

  it("a cookie route whose hello fails is unavailable and backs off, never signed out", async () => {
    const h = harness((async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch);
    h.registry.add(webEnvironment("ws://10.0.0.9:7677/ws"));
    await flush();
    expect(h.transports).toHaveLength(0);
    const status = h.registry.statusOf("web");
    expect(status.transport).not.toBe("unauthorized");
    expect(status.lastError).toBe("unavailable: Failed to fetch");
    expect(status.nextRetryAt).not.toBeNull();
  });

  it("names the environments whose host is slow to answer, one set per change", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    let heard = 0;
    h.registry.subscribe(() => heard++);
    expect([...h.registry.slowEnvironments()]).toEqual([]);
    h.transports[0].answer(12_000);
    const slow = h.registry.slowEnvironments();
    expect([...slow]).toEqual(["local"]);
    expect(h.registry.slowSince("local")).not.toBeNull();
    expect(heard).toBe(1);
    h.transports[0].answer(30_000, true);
    expect(h.registry.slowEnvironments()).toBe(slow);
    expect(heard).toBe(1);
    h.transports[0].answer(120);
    expect([...h.registry.slowEnvironments()]).toEqual([]);
    expect(h.registry.slowSince("local")).toBeNull();
    expect(heard).toBe(2);
    h.transports[0].answer(9_000);
    h.registry.remove("local");
    expect([...h.registry.slowEnvironments()]).toEqual([]);
  });
});

describe("a linked computer's name", () => {
  it("is what its hello says, over the name saved here; this window's own computer keeps its word", async () => {
    const h = harness();
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello({ ...HELLO, environmentId: "env_mac", name: "Desk Mac" });
    await flush();
    h.registry.add(SAVED);
    await flush();
    expect(h.registry.environment("env_box")?.name).toBe("box");
    h.transports[0].requests[0].resolve({ ticket: "tk_1", expiresIn: 30000 });
    await flush();
    h.transports[1].answerHello({ ...HELLO, environmentId: "env_box", name: "studio" });
    await flush();
    expect(h.registry.environment("env_box")?.name).toBe("studio");
    expect(h.registry.environmentsSnapshot().find((e) => e.id === "env_box")?.name).toBe("studio");
    expect(h.registry.environment("local")?.name).toBe(localEnvironment(4000).name);
  });
});

describe("environment zero", () => {
  it("carries this machine's platform, so its desktop rows are drawn; none where the page has no native side", () => {
    expect(localEnvironment(4000, "win32")).toMatchObject({ id: "local", platform: "win32" });
    expect(localEnvironment(4000, "darwin").platform).toBe("darwin");
    expect("platform" in localEnvironment(4000, "")).toBe(false);
  });
});

describe("/ui's host name", () => {
  it("takes the host's own name from its hello in the page address's place, once", async () => {
    const { webEnvironment, webEnvironmentNamed } = await import("./registry");
    const env = webEnvironment("wss://tc.example.com/ws", "tc.example.com");
    const hello = { environmentId: "env_box", contract: 1, caps: [], name: "The box" };
    expect(webEnvironmentNamed(env, hello)).toMatchObject({ name: "The box", routes: env.routes });
    expect(webEnvironmentNamed({ ...env, name: "The box" }, hello)).toBeNull();
    expect(webEnvironmentNamed(env, { ...hello, name: undefined })).toBeNull();
    expect(webEnvironmentNamed(env, null)).toBeNull();
  });

  it("the window hooks hand every supervisor the page's visibility: hidden, no heartbeat; visible, one ask after 10 s quiet", async () => {
    const h = harness();
    const listeners = new Map<string, () => void>();
    const doc = { visibilityState: "hidden", addEventListener: (k: string, f: () => void) => listeners.set(k, f), removeEventListener: () => undefined };
    const win = { document: doc, navigator: { onLine: true }, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as Window;
    const off = h.registry.installWindowHooks(win);
    h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    await h.clock.advance(30_000);
    expect(h.transports[0].requests).toHaveLength(0);
    doc.visibilityState = "visible";
    listeners.get("visibilitychange")!();
    await flush();
    // Coming forward probes once (workspace.list); its answer is the last frame, and 10 s of quiet after it one beat.
    expect(h.transports[0].requests.map((r) => r.method)).toEqual(["workspace.list"]);
    h.transports[0].requests[0].resolve([]);
    h.transports[0].receive(100, h.clock.now());
    await h.clock.advance(10_000);
    expect(h.transports[0].requests.map((r) => r.method)).toEqual(["workspace.list", "away.get"]);
    off();
  });

  it("a held press cut by the heartbeat's close is not sent again on the new socket", async () => {
    const h = harness();
    const listeners = new Map<string, () => void>();
    const doc = { visibilityState: "visible", addEventListener: (k: string, f: () => void) => listeners.set(k, f), removeEventListener: () => undefined };
    const win = { document: doc, navigator: { onLine: true }, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as Window;
    const off = h.registry.installWindowHooks(win);
    const link = h.registry.add(localEnvironment(4000));
    await flush();
    h.transports[0].answerHello();
    await flush();
    let outcome = "";
    const press = link.request("work.outbox.decide", { ids: ["held_1"], decision: "send" }).then(
      () => (outcome = "answered"),
      (e: Error) => (outcome = e.message),
    );
    await flush();
    expect(h.transports[0].requests.filter((r) => r.method === "work.outbox.decide")).toHaveLength(1);
    // The link goes silent: with the press out the heartbeat allows five missed beats (35 s), then closes and redials.
    await h.clock.advance(34_999);
    expect(h.transports).toHaveLength(1);
    await h.clock.advance(1);
    await press;
    expect(outcome).toBe("connection closed");
    expect(h.transports).toHaveLength(2);
    h.transports[1].answerHello();
    await flush();
    await h.clock.advance(15_000);
    expect(h.transports).toHaveLength(2);
    expect(h.transports[1].requests.map((r) => r.method)).toEqual(["away.get", "away.get"]);
    expect(h.transports[1].requests.some((r) => r.method === "work.outbox.decide")).toBe(false);
    off();
  });

  it("fires onBuildChanged before link.onOpen when a host reconnects on a new build, and not on same-build reconnects", async () => {
    const h = harness();
    const events: string[] = [];
    const offBuild = h.registry.onBuildChanged((id) => events.push(`build:${id}`));
    const link = h.registry.add(localEnvironment(4000));
    link.onOpen(() => events.push("open"));
    await flush();
    const buildA = { release: 541, version: "1.0.541", sha: "a".repeat(40), platform: "linux" };
    const buildB = { release: 542, version: "1.0.542", sha: "b".repeat(40), platform: "linux" };
    h.transports[0].answerHello({ ...HELLO, build: buildA });
    await flush();
    expect(events).toEqual(["open"]);
    // Same-build reconnect: onBuildChanged does not fire.
    h.transports[0].drop();
    await flush();
    await h.clock.advance(2_000);
    h.transports[1].answerHello({ ...HELLO, build: buildA });
    await flush();
    expect(events).toEqual(["open", "open"]);
    // New-build reconnect: onBuildChanged fires before link.onOpen so caches clear before open listeners run.
    h.transports[1].drop();
    await flush();
    await h.clock.advance(5_000);
    h.transports[2].answerHello({ ...HELLO, build: buildB });
    await flush();
    expect(events).toEqual(["open", "open", "build:local", "open"]);
    offBuild();
  });
});

