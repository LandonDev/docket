// @vitest-environment jsdom
/** One Docket's own places that name a thread they did not open, archived by now (lib/tcserver/wanted.dom.test.tsx has the shared ones). */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "../../components/ui/tooltip";
import { sessionStore } from "../../lib/tcserver/store";
import { workspaceStore } from "../../lib/tcserver/workspaces";
import { FakeMetaLink, wireMeta } from "../../test/fakeMetaLink";
import { ThreadState } from "./asks/Asks";
import { Result } from "./awayHistory/AwayHistory";

class AskLink extends FakeMetaLink {
  features = ["list.ids"];
  override request<T>(method: string, params?: { ids?: string[] }): Promise<T> {
    if (method !== "session.list" || !params?.ids) return super.request(method);
    return Promise.resolve([wireMeta("oldmaps1", { title: "Draw the maps", archived: true, status: "idle", projectId: "p" })] as T);
  }
}

beforeEach(async () => {
  sessionStore.attach(new AskLink());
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
