// @vitest-environment jsdom
/**
 * Tasks and Agenda read through the window's kept answers (tasks/kept.ts): a second visit paints the rows the first
 * read in its first commit, its region busy, and a row the live answer no longer names leaves when that answer lands.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { mountProbe } from "../../test/renderProbe";
import { registry } from "../../lib/connection";
import { KeptRegion, resetLifeos, setLifeosStatus, useKeptRegion, useLifeosSession } from "../shell/lifeos";
import type { AgendaClient, TasksClient } from "./client";
import { keptAgenda, keptTasks } from "./kept";

/** A fake Convex client: a query has a local result only while subscribed, answered from `server` a microtask later. */
type Fake = { subs: Map<string, Set<() => void>>; local: Map<string, unknown> };
const server = vi.hoisted(() => new Map<string, unknown>());
vi.mock("convex/react", async () => {
  const { getFunctionName: nameOf } = await import("convex/server");
  return {
    ConvexReactClient: class {
      fake: Fake = { subs: new Map(), local: new Map() };
      setAuth() {}
      close() {
        return Promise.resolve();
      }
      watchQuery(ref: never, args: Record<string, unknown>) {
        const key = `${nameOf(ref)}|${JSON.stringify(args)}`;
        const fake = this.fake;
        return {
          localQueryResult: () => (fake.subs.get(key)?.size ? fake.local.get(key) : undefined),
          onUpdate(fn: () => void) {
            const set = fake.subs.get(key) ?? new Set();
            fake.subs.set(key, set);
            set.add(fn);
            if (server.has(key) && !fake.local.has(key))
              queueMicrotask(() => {
                if (!set.size) return;
                fake.local.set(key, server.get(key));
                for (const f of set) f();
              });
            return () => {
              set.delete(fn);
              if (!set.size) fake.local.delete(key);
            };
          },
        };
      }
    },
  };
});

const connected = { lifeos: { state: "connected" as const, ownerId: "landon", since: 1 }, keys: [] };
function fakeHost() {
  const link = {
    environmentId: "env_box",
    connected: true,
    request: vi.fn((method: string) => Promise.resolve(method === "work.lifeos.status" ? connected : { ok: true, jwt: "jwt-1", expiresAt: 2, url: "https://lifeos.test" })),
    onPush: () => () => {},
    onOpen: () => () => {},
  };
  vi.spyOn(registry, "linkOf").mockReturnValue(link as never);
  vi.spyOn(registry, "has").mockReturnValue(true);
}
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

/** The kit's clients stand behind the kept reads only for what is not read: here, nothing. */
const kitTasks = { useOpenTasks: () => undefined, useProjectsById: () => undefined } as unknown as TasksClient;
const kitAgenda = { useEvents: () => undefined } as unknown as AgendaClient;

const DAY = 86_400_000;
const seen: string[] = [];
function TasksList() {
  const session = useLifeosSession("env_box", "purdue");
  const rows = keptTasks(kitTasks, session, "purdue").useOpenTasks();
  seen.push(rows ? rows.map((t) => t.title).join(",") : "bones");
  return rows ? <ul data-rows>{rows.map((t) => <li key={t._id}>{t.title}</li>)}</ul> : <div data-bones />;
}
function AgendaList() {
  const session = useLifeosSession("env_box", "purdue");
  const rows = keptAgenda(kitAgenda, session, "purdue").useEvents(0, DAY);
  seen.push(rows ? rows.map((e) => e.title).join(",") : "bones");
  return rows ? <ul data-rows>{rows.map((e) => <li key={e._id}>{e.title}</li>)}</ul> : <div data-bones />;
}
function Frame({ list }: { list: "tasks" | "agenda" }) {
  const kept = useKeptRegion();
  return (
    <div role="region" aria-busy={kept.busy || undefined}>
      <KeptRegion value={kept.scope}>{list === "tasks" ? <TasksList /> : <AgendaList />}</KeptRegion>
    </div>
  );
}

afterEach(() => {
  cleanup();
  resetLifeos();
  server.clear();
  seen.length = 0;
  vi.restoreAllMocks();
});

const CASES = [
  { list: "tasks" as const, key: `tasks:list|${JSON.stringify({ sector: "purdue" })}`, row: (id: string, title: string) => ({ _id: id, title }) },
  { list: "agenda" as const, key: `events:range|${JSON.stringify({ from: 0, to: DAY, sector: "purdue" })}`, row: (id: string, title: string) => ({ _id: id, title, startsAt: 1 }) },
];

describe.each(CASES)("$list's rows, kept", ({ list, key, row }) => {
  it("paints the last rows in a visit's first commit, busy, and a row gone from the live answer leaves when it lands", async () => {
    fakeHost();
    setLifeosStatus("env_box", connected);
    server.set(key, [row("a", "Book the arena"), row("b", "Order headsets")]);
    const first = mountProbe(<Frame list={list} />);
    await flush();
    expect(first.container.textContent).toBe("Book the arena" + "Order headsets");
    first.unmount();
    seen.length = 0;
    // Done on the phone while he was away: the live answer no longer names it.
    server.set(key, [row("a", "Book the arena")]);
    const again = mountProbe(<Frame list={list} />);
    expect(seen[0]).toBe("Book the arena,Order headsets");
    expect(again.container.querySelector("[data-bones]")).toBeNull();
    expect(again.container.querySelector("[role=region]")?.getAttribute("aria-busy")).toBe("true");
    await flush();
    expect(again.container.textContent).toBe("Book the arena");
    expect(again.container.querySelector("[role=region]")?.hasAttribute("aria-busy")).toBe(false);
  });
});
