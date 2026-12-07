// A LifeOS and a host for meeting pickers' DOM tests: the real seam (data.ts) over a FakeConvex on the
// workspace's sector session, and a host link that answers from the test. Used by nothing in the app.
import { registry } from "../../lib/connection";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { resetLifeos, type LifeosSession } from "../shell/lifeos";
import { FakeConvex, fakeSession } from "../today/fakeLifeos";
import type { WorkViewProps } from "../views/registry";
import { closeLayer, setPlace } from "./place";
import { PEOPLE, TARGETS } from "./samples";

export type HostAnswer = (method: string, params: Record<string, unknown>) => unknown;

/** Every link of the window answers from `answer`; a method it leaves undefined is refused, as a host from before it would. */
export function fakeHost(answer: HostAnswer): { asked: { method: string; params: Record<string, unknown> }[] } {
  const asked: { method: string; params: Record<string, unknown> }[] = [];
  const link = {
    environmentId: "box",
    connected: true,
    onOpen: () => () => {},
    onClose: () => () => {},
    onPush: () => () => {},
    onStatus: () => () => {},
    request: async (method: string, params: Record<string, unknown> = {}) => {
      asked.push({ method, params });
      const got = answer(method, params);
      if (got === undefined) throw new Error(`unknown method ${method}`);
      return got;
    },
  };
  Object.assign(registry, { linkOf: () => link, link: () => link, environments: () => [] });
  return { asked };
}

/** A job's LifeOS with the people and calendar it lists, and whatever else the test answers. */
export function stand(answers: Record<string, unknown | ((args: Record<string, unknown>) => unknown)> = {}): { convex: FakeConvex; lifeos: LifeosSession } {
  resetLifeos();
  closeLayer();
  setPlace("ws", { poll: null, page: null, booking: null });
  const convex = new FakeConvex();
  convex.answer("people:directory", PEOPLE).answer("meet:targets", TARGETS);
  for (const [name, value] of Object.entries(answers)) convex.answer(name, value);
  return { convex, lifeos: fakeSession("box", convex, "purdue") };
}

export const WORKSPACE = { id: "ws", name: "Purdue Esports", path: "/w/Purdue Esports", kind: "work", sector: "purdue", environmentId: "box", createdAt: 1 } as unknown as WorkspaceMeta;

export const viewProps = (lifeos: LifeosSession): WorkViewProps => ({ env: "box", workspace: WORKSPACE, sector: "purdue", lifeos, startThread: () => {} });

/** The writes LifeOS was asked for, by name. */
export const writesOf = (convex: FakeConvex, name: string): Record<string, unknown>[] => convex.writes.filter((w) => w.name === name).map((w) => w.args);
