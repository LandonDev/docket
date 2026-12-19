import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  webMode: false,
  port: 4321,
  bound: [] as unknown[],
  portAsks: 0,
  portReady: null as Promise<number> | null,
  secret: "s3cret" as string | null,
}));
vi.mock("../native", () => ({
  isWebMode: () => native.webMode,
  getServerPort: () => {
    native.portAsks++;
    return native.portReady ?? Promise.resolve(native.port);
  },
  getWindowSecret: () => Promise.resolve(native.secret),
  bindServer: (router: unknown) => native.bound.push(router),
  thisDesktopName: () => "This Mac",
}));
vi.mock("../nativeWeb", () => ({ webSocketUrl: () => "wss://box.example/ws" }));
vi.mock("./smoke", () => ({ smoke: () => Promise.reject(new Error("not in tests")) }));

class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  sent: string[] = [];
  send(data: string) {
    this.sent.push(data);
  }
  close() {}
  hello(environmentId: string) {
    this.onmessage?.({ data: JSON.stringify({ push: "hello", environmentId, contract: 3, caps: ["read"] }) });
  }
}

const { registry } = await import("../connection");
const { initServerLink, loadSavedEnvironments } = await import("./link");

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  FakeSocket.instances = [];
  native.bound = [];
  native.webMode = false;
  native.portAsks = 0;
  native.portReady = null;
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  registry.reset();
  registry.setPrimary("local");
  vi.unstubAllGlobals();
});

describe("initServerLink", () => {
  it("the desktop window adds environment zero from preload's port, exactly as the single client connected", async () => {
    initServerLink();
    expect(native.bound).toEqual([registry]);
    await flush();
    expect(registry.environments()).toEqual([
      {
        id: "local",
        name: "This Mac",
        routes: [{ url: "ws://127.0.0.1:4321", kind: "loopback", credential: "implicit" }],
        credentialRef: null,
      },
    ]);
    expect(registry.primaryEnvironmentId).toBe("local");
    expect(FakeSocket.instances.map((s) => s.url)).toEqual(["ws://127.0.0.1:4321"]);
    FakeSocket.instances[0].hello("env_mac");
    await flush();
    expect(registry.statusOf("local")).toMatchObject({ transport: "open", lastHello: { environmentId: "env_mac" } });
    expect(registry.primary().connected).toBe(true);
    // this boot's secret, said on the window's own socket once the host has said hello (shared/windowProof.ts)
    expect(FakeSocket.instances[0].sent).toContain("#window s3cret");
  });

  it("a window made before the server asks for the port once, and opens its local link when the server is up", async () => {
    let serverUp!: (port: number) => void;
    native.portReady = new Promise<number>((resolve) => (serverUp = resolve));
    initServerLink();
    await flush();
    await flush();
    // the server is still starting: main's handler holds the one answer (src/main/index.ts `server-port`)
    expect(native.portAsks).toBe(1);
    expect(registry.environments()).toEqual([]);
    expect(FakeSocket.instances).toEqual([]);
    serverUp(5555);
    await flush();
    expect(native.portAsks).toBe(1);
    expect(FakeSocket.instances.map((s) => s.url)).toEqual(["ws://127.0.0.1:5555"]);
  });

  it("the page at /ui has exactly one environment: its own origin, the cookie on the upgrade", async () => {
    native.webMode = true;
    vi.stubGlobal("location", { hostname: "box.example" });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ key: { id: "k" } })));
    initServerLink();
    await flush();
    expect(registry.environments().map((e) => e.id)).toEqual(["web"]);
    expect(registry.primaryEnvironmentId).toBe("web");
    expect(registry.environment("web")?.routes).toEqual([
      { url: "wss://box.example/ws", kind: "tunnel", credential: "cookie" },
    ]);
    expect(FakeSocket.instances.map((s) => s.url)).toEqual(["wss://box.example/ws"]);
    expect(registry.primary()).toBe(registry.linkOf("web"));
  });
});

describe("initServerLink at /ui, signed out", () => {
  it("a cookie the host no longer knows sends the page to /pair?signed-out once", async () => {
    native.webMode = true;
    const replace = vi.fn();
    vi.stubGlobal("location", { hostname: "box.example", replace });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ environmentId: "env_box", contract: 3 })));
    initServerLink();
    await flush();
    await flush();
    expect(FakeSocket.instances).toHaveLength(0);
    expect(replace.mock.calls).toEqual([["/pair?signed-out"]]);
  });
});

describe("loadSavedEnvironments", () => {
  it("adds the hosts the main process keeps keys for and drops the ones it forgot", async () => {
    initServerLink();
    await flush();
    const rows = [
      { id: "env_box", name: "box", routes: [{ url: "wss://box.example/ws", kind: "tunnel" as const }] },
      { id: "env_mini", name: "mini", routes: [{ url: "ws://10.0.0.9:7677/ws", kind: "lan" as const }] },
    ];
    const link = { request: vi.fn().mockResolvedValue(rows) } as never;
    await loadSavedEnvironments(link);
    expect(registry.environments().map((e) => e.id)).toEqual(["local", "env_box", "env_mini"]);
    expect(registry.environment("env_box")).toEqual({
      id: "env_box",
      name: "box",
      routes: [{ url: "wss://box.example/ws", kind: "tunnel", credential: "key" }],
      credentialRef: "env_box",
    });
    const removed: string[] = [];
    registry.onLink((l, event) => {
      if (event === "removed") removed.push(l.environmentId);
    });
    await loadSavedEnvironments({ request: vi.fn().mockResolvedValue([rows[0]]) } as never);
    expect(registry.environments().map((e) => e.id)).toEqual(["local", "env_box"]);
    expect(removed).toEqual(["env_mini"]);
  });
});
