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
  it("opens as written on the thread's own host", () => {
    expect(lookOpenUrl("http://localhost:5199/looks/a?x=1", "local", [], "mac")).toBe("http://localhost:5199/looks/a?x=1");
    expect(lookOpenUrl("http://127.0.0.1:5199/looks/a", "mac", [], "mac")).toBe("http://127.0.0.1:5199/looks/a");
  });

  it("opens through this Mac's forward of the port from another host, path and query kept, the number the Mac bound", () => {
    expect(lookOpenUrl("http://localhost:5199/looks/a?x=1#top", "box", [port(5199, "box", 5199)], "mac")).toBe("http://localhost:5199/looks/a?x=1#top");
    expect(lookOpenUrl("http://localhost:5173/looks/a", "box", [port(5173, "box", 5174)], "mac")).toBe("http://localhost:5174/looks/a");
    expect(lookOpenUrl("http://0.0.0.0:5173/", "box", [port(5173, "box", 5174)], "mac")).toBe("http://localhost:5174/");
    // The forward carries the bytes as they are: a server that speaks TLS keeps its scheme.
    expect(lookOpenUrl("https://localhost:5173/a", "box", [port(5173, "box", 5174)], "mac")).toBe("https://localhost:5174/a");
  });

  it("cannot open when the server is not up, its port is another host's, or it is not forwarded here", () => {
    expect(lookOpenUrl("http://localhost:5199/a", "box", [], "mac")).toBeNull();
    expect(lookOpenUrl("http://localhost:5199/a", "box", [port(5199, "box", 5199, { removedAt: 5 })], "mac")).toBeNull();
    expect(lookOpenUrl("http://localhost:5199/a", "box", [port(5199, "other", 5199)], "mac")).toBeNull();
    expect(lookOpenUrl("http://localhost:5199/a", "box", [port(5199, "box", null)], "mac")).toBeNull();
  });

  it("opens any other address as written, and nothing that is no web address", () => {
    expect(lookOpenUrl("https://looks.example.com/a", "box", [], "mac")).toBe("https://looks.example.com/a");
    expect(lookOpenUrl("file:///etc/passwd", "box", [], "mac")).toBeNull();
    expect(lookOpenUrl("not a url", "box", [], "mac")).toBeNull();
  });
});
