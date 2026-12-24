import { expect, it } from "vitest";
import type { WorkspaceMeta } from "../../lib/tcserver/types";
import { filingOf } from "./filing";

it("offers the other jobs once: another computer's stand-in of a job is none", () => {
  const job = (id: string, environmentId: string, home?: string) => ({ id, environmentId, name: id, path: `/${id}`, kind: "work", ...(home ? { home } : {}) }) as WorkspaceMeta;
  const workspaces = [job("lab", "box"), job("team", "box"), job("team-copy", "mac", "box")];
  expect(filingOf({ workspaceId: "lab" }, workspaces, [], []).others.map((w) => w.id)).toEqual(["team"]);
});
