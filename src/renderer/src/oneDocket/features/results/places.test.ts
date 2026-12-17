import { expect, it } from "vitest";
import { workspaceIdentity } from "../../identity";
import { threadKey } from "../../navigation/routes";
import type { FramePorts } from "../../ports";
import { resultPlaces } from "./places";

it("joins Away and saved results by host and thread, including a host with no window link", () => {
  const identity = workspaceIdentity({
    primary: "box", box: "box", ownOrder: [], workOn: new Set(["box"]), reachable: new Set(["box"]),
    links: [], workspaces: [{ environmentId: "box", id: "work", kind: "work", sector: "lab", name: "Lab", path: "/lab", createdAt: 1, git: false }],
  });
  const here = { host: "box", sessionId: "same" };
  const far = { ...here, host: "unknown" };
  const rows = [
    { ref: here, workspace: { host: "box", workspaceId: "work" } },
    { ref: far, workspace: null, scope: "work" },
  ];
  const ports = { identity, activity: { getSnapshot: () => ({ rows }) } } as unknown as FramePorts;
  const places = resultPlaces(ports);
  expect(places.get(threadKey(here))).toEqual({ workspaceKey: "job:lab", label: "Lab", mixed: false });
  expect(places.get(threadKey(far))).toMatchObject({ workspaceKey: "workChats", label: "Work Chats" });
});
