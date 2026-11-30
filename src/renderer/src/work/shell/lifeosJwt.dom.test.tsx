// @vitest-environment jsdom
/**
 * A session's JWT asks (`work.lifeos.jwt`), joined while one is out and never kept past its answer (lib/joinAsk.ts):
 * the client's refreshes at once send one ask, and a refresh or a reconnect after the answer asks again.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { mountProbe } from "../../test/renderProbe";
import { registry } from "../../lib/connection";
import { resetLifeos, setLifeosStatus, useLifeosSession } from "./lifeos";

/** Each Convex client's token fetcher, as `setAuth` hands it. */
const fetchers = vi.hoisted(() => [] as ((args: { forceRefreshToken: boolean }) => Promise<string | null>)[]);
vi.mock("convex/react", () => ({
  ConvexReactClient: class {
    setAuth(fetcher: (args: { forceRefreshToken: boolean }) => Promise<string | null>) {
      fetchers.push(fetcher);
    }
    close() {
      return Promise.resolve();
    }
  },
}));

const connected = { lifeos: { state: "connected" as const, ownerId: "landon", since: 1 }, keys: [] };
const signedOut = { lifeos: { state: "signed-out" as const }, keys: [] } as never;
/** The JWT asks the test answers by hand. */
const out: ((jwt: string) => void)[] = [];
function fakeHost() {
  const link = {
    environmentId: "env_box",
    connected: true,
    request: vi.fn((method: string) =>
      method === "work.lifeos.status" ? Promise.resolve(connected) : new Promise((resolve) => out.push((jwt) => resolve({ ok: true, jwt, expiresAt: 2, url: "https://lifeos.test" })))),
    onPush: () => () => {},
    onOpen: () => () => {},
  };
  vi.spyOn(registry, "linkOf").mockReturnValue(link as never);
  vi.spyOn(registry, "has").mockReturnValue(true);
  return link;
}
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const jwtAsks = (link: ReturnType<typeof fakeHost>) => link.request.mock.calls.filter(([method]) => method === "work.lifeos.jwt").length;

function Reader() {
  useLifeosSession("env_box", "purdue");
  return null;
}

afterEach(() => {
  cleanup();
  resetLifeos();
  fetchers.length = 0;
  out.length = 0;
  vi.restoreAllMocks();
});

describe("a session's JWT asks", () => {
  it("joins the client's refreshes made at once, and asks again for one after the answer", async () => {
    const link = fakeHost();
    setLifeosStatus("env_box", connected);
    mountProbe(<Reader />);
    await flush();
    expect(jwtAsks(link)).toBe(1);
    out[0]!("jwt-1");
    await flush();
    const fetch = fetchers[0]!;
    // The first fetch is the JWT the session opened with: no ask.
    await expect(fetch({ forceRefreshToken: false })).resolves.toBe("jwt-1");
    const a = fetch({ forceRefreshToken: true });
    const b = fetch({ forceRefreshToken: true });
    expect(jwtAsks(link)).toBe(2);
    out[1]!("jwt-2");
    await expect(a).resolves.toBe("jwt-2");
    await expect(b).resolves.toBe("jwt-2");
    const c = fetch({ forceRefreshToken: true });
    expect(jwtAsks(link)).toBe(3);
    out[2]!("jwt-3");
    await expect(c).resolves.toBe("jwt-3");
  });

  it("asks again when the host comes back connected after its session went down", async () => {
    const link = fakeHost();
    setLifeosStatus("env_box", connected);
    mountProbe(<Reader />);
    await flush();
    out[0]!("jwt-1");
    await flush();
    act(() => setLifeosStatus("env_box", signedOut));
    await flush();
    act(() => setLifeosStatus("env_box", connected));
    await flush();
    expect(jwtAsks(link)).toBe(2);
  });
});
