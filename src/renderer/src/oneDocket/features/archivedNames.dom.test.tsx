// @vitest-environment jsdom
/** One Docket's own places that name a thread they did not open, archived by now (lib/tcserver/wanted.dom.test.tsx has the shared ones). */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "../../components/ui/tooltip";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { FakeMetaLink, wireMeta } from "../../test/fakeMetaLink";
import { workspaceIdentity } from "../identity";
import { ThreadState } from "./asks/Asks";
import { Result } from "./awayHistory/AwayHistory";
import type { WorkspaceLinks } from "./combine";
import { projectPolicy } from "./project/start";

class AskLink extends FakeMetaLink {
  features = ["list.ids"];
  archived = [wireMeta("oldmaps1", { title: "Draw the maps", archived: true, status: "idle", projectId: "p" })];
  override request<T>(method: string, params?: { archived?: boolean; ids?: string[] }): Promise<T> {
    if (method !== "session.list" || !params?.archived) return super.request(method);
    return Promise.resolve(this.archived.filter((m) => !params.ids || params.ids.includes(m.id)) as T);
  }
}

let link: AskLink;
beforeEach(async () => {
  sessionStore.attach((link = new AskLink()));
  await sessionStore.ready();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStore.reset();
});

it("an ask's thread shows its state, archived by now or not", async () => {
  const { container } = render(<ThreadState thread={{ host: "box", sessionId: "oldmaps1", title: "Draw the maps" } as never} />);
  expect(container.innerHTML).toBe("");
  await waitFor(() => expect(container.innerHTML).not.toBe(""));
});

it("a notice of a time away says its archived thread's project", async () => {
  const project = { id: "p", environmentId: "local", workspaceId: "w", name: "Harbour", cwd: "/repo" };
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ workspaces: [], projects: [project] } as never);
  const row = { key: "k", ts: 1, away: { kind: "decision", text: "Kept it" }, title: "Draw the maps", sessionId: "oldmaps1", environmentId: "local", host: "local", name: "This Mac", workspace: "Maps", project: null, model: null, provider: "claude" };
  render(
    <TooltipProvider>
      <Result row={row as never} identity={{ groupFor: () => undefined } as never} visit={() => {}} />
    </TooltipProvider>,
  );
  await waitFor(() => expect(screen.getByText(/Harbour/)).toBeTruthy());
});

it("a new draft in a repo is filed by the threads of the lists, never by one that something named", async () => {
  const repo = { id: "site", environmentId: "local", name: "Site", path: "/site" };
  const root = { workspaceId: "site", environmentId: "local", cwd: "/site", mode: "local" };
  const projects = [{ ...root, id: "p", createdAt: 1 }, { ...root, id: "q", createdAt: 2 }] as never[];
  vi.spyOn(workspaceStore, "getSnapshot").mockReturnValue({ ...workspaceStore.getSnapshot(), workspaces: [repo] as never, projects });
  const identity = workspaceIdentity({ workspaces: [repo] as never, primary: "local", box: "local", reachable: new Set(["local"]), workOn: new Set(), ownOrder: [], links: [] });
  const policy = projectPolicy({ identity, workspaceLinks: { identity, links: [], state: () => "ready" } as unknown as WorkspaceLinks }, "repo:site");
  const filed = () => policy.place!({ projectId: null, workspaceId: "site", cwd: "/site" }, projects, null)?.projectId;
  link.metas = [wireMeta("live0001", { status: "idle", projectId: "p" })];
  link.archived = [wireMeta("elsewhere", { archived: true, status: "idle", projectId: "q", createdAt: Date.now() + 60_000 })];
  sessionStore.reset();
  sessionStore.attach(link);
  await sessionStore.ready();
  expect(filed()).toBe("p");
  await act(() => sessionStore.namedBy("local", ["elsewhere"]));
  await waitFor(() => expect(sessionStore.metaOf("elsewhere")).not.toBeNull());
  expect(filed()).toBe("p");
  await act(() => sessionStore.ensureArchived("local"));
  expect(filed()).toBe("q");
});
