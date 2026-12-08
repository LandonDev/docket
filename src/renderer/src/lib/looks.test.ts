import { describe, expect, it, vi } from "vitest";
import type { ThreadResource } from "@shared/contract-resources";

vi.mock("./connection", () => ({ registry: { onLink: () => () => {}, linkOf: () => ({ request: async () => null }) } }));
vi.mock("../chrome/lightboxStore", () => ({ imageDataFor: async () => null }));

import { lookOpenUrl } from "./looks";

const port = (number: number, environmentId: string, macPort: number | null, over: Partial<ThreadResource> = {}): ThreadResource =>
  ({
    id: `r${number}`,
    sessionId: "proto",
    environmentId,
    kind: "port",
    identifier: String(number),
    label: "",
    branch: null,
    createdAt: 1,
    removeRequestedAt: null,
    removedAt: null,
    note: null,
    forwards: macPort === null ? [] : [{ environmentId: "mac", macPort, error: null }],
    ...over,
  }) as unknown as ThreadResource;

describe("where a look's live address opens (lookOpenUrl)", () => {
  it("opens as written on the thread's own host, while its own server's row is live", () => {
    expect(lookOpenUrl("http://localhost:5199/looks/a?x=1", "local", [port(5199, "mac", null)], "mac", "proto")).toBe("http://localhost:5199/looks/a?x=1");
    expect(lookOpenUrl("http://127.0.0.1:5199/looks/a", "mac", [port(5199, "mac", null)], "mac", "proto")).toBe("http://127.0.0.1:5199/looks/a");
  });

  it("opens through this Mac's forward of the port from another host, path and query kept, the number the Mac bound", () => {
    expect(lookOpenUrl("http://localhost:5199/looks/a?x=1#top", "box", [port(5199, "box", 5199)], "mac", "proto")).toBe("http://localhost:5199/looks/a?x=1#top");
    expect(lookOpenUrl("http://localhost:5173/looks/a", "box", [port(5173, "box", 5174)], "mac", "proto")).toBe("http://localhost:5174/looks/a");
    expect(lookOpenUrl("http://0.0.0.0:5173/", "box", [port(5173, "box", 5174)], "mac", "proto")).toBe("http://localhost:5174/");
    // The forward carries the bytes as they are: a server that speaks TLS keeps its scheme.
    expect(lookOpenUrl("https://localhost:5173/a", "box", [port(5173, "box", 5174)], "mac", "proto")).toBe("https://localhost:5174/a");
  });

  it("cannot open when the server is not up, its port is another host's or another thread's, or it is not forwarded here", () => {
    expect(lookOpenUrl("http://localhost:5199/a", "box", [], "mac", "proto")).toBeNull();
    expect(lookOpenUrl("http://localhost:5199/a", "box", [port(5199, "box", 5199, { removedAt: 5 })], "mac", "proto")).toBeNull();
    expect(lookOpenUrl("http://localhost:5199/a", "box", [port(5199, "other", 5199)], "mac", "proto")).toBeNull();
    expect(lookOpenUrl("http://localhost:5199/a", "box", [port(5199, "box", null)], "mac", "proto")).toBeNull();
    // The same number filed under another thread is no endpoint of this look's.
    expect(lookOpenUrl("http://localhost:5199/a", "box", [port(5199, "box", 5199, { sessionId: "other" })], "mac", "proto")).toBeNull();
    // On its own host too: a server that stopped, or another thread's, opens nothing.
    expect(lookOpenUrl("http://localhost:5199/a", "local", [], "mac", "proto")).toBeNull();
    expect(lookOpenUrl("http://localhost:5199/a", "local", [port(5199, "mac", null, { removedAt: 5 })], "mac", "proto")).toBeNull();
    expect(lookOpenUrl("http://localhost:5199/a", "mac", [port(5199, "mac", null, { sessionId: "other" })], "mac", "proto")).toBeNull();
  });

  it("opens any other address as written, and nothing that is no web address", () => {
    expect(lookOpenUrl("https://looks.example.com/a", "box", [], "mac", "proto")).toBe("https://looks.example.com/a");
    expect(lookOpenUrl("file:///etc/passwd", "box", [], "mac", "proto")).toBeNull();
    expect(lookOpenUrl("not a url", "box", [], "mac", "proto")).toBeNull();
  });
});

describe("Open live follows the forward as this Mac holds it now", () => {
  const host = (forwards: { port: number; macPort: number | null; error?: string | null }[], over: { connected?: boolean; enabled?: boolean } = {}) => [
    { environmentId: "box", name: "box", enabled: over.enabled ?? true, connected: over.connected ?? true, forwards: forwards.map((f) => ({ id: `f${f.port}`, label: "", title: "", connections: 0, error: f.error ?? null, ...f })) },
  ];
  it("opens at the number held now, and at none once the link or the forward went, whatever the row last said", () => {
    const rows = [port(5173, "box", 5174)];
    expect(lookOpenUrl("http://localhost:5173/a", "box", rows, "mac", "proto", host([{ port: 5173, macPort: 5181 }]))).toBe("http://localhost:5181/a");
    // The link dropped: the Mac took its forward down before the host could say so.
    expect(lookOpenUrl("http://localhost:5173/a", "box", rows, "mac", "proto", host([{ port: 5173, macPort: 5181 }], { connected: false }))).toBeNull();
    expect(lookOpenUrl("http://localhost:5173/a", "box", rows, "mac", "proto", host([]))).toBeNull();
    expect(lookOpenUrl("http://localhost:5173/a", "box", rows, "mac", "proto", host([{ port: 5173, macPort: null, error: "taken" }]))).toBeNull();
    // A public address keeps its browser action.
    expect(lookOpenUrl("https://looks.example.com/a", "box", [], "mac", "proto", host([]))).toBe("https://looks.example.com/a");
  });
});
