// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Link } from "../../../lib/tcserver/store";
import { WorkspaceGlyph } from "../../../chrome/WorkspaceGlyph";
import { ProjectMark } from "./ProjectMark";
import { workspaceIdentity } from "../../identity";
import { workspaceStore } from "../../../lib/tcserver/workspaces";

const PNG = "data:image/png;base64,AAAA";
const ROW = { id: "w1", name: "w1", path: "/home/me/w1", git: true, createdAt: 1 };
/** One computer: `opens` and `drops` its link, and refuses an ask while it is down, as a link does. */
function computer() {
  const open = new Set<() => void>(), close = new Set<() => void>(), asked: string[] = [], cut = new Set<(why: Error) => void>();
  let answers = true;
  const link = {
    environmentId: "a", profile: "local", connected: false,
    onPush: () => () => {},
    onClose: (l: () => void) => (close.add(l), () => close.delete(l)),
    onOpen: (l: () => void) => (open.add(l), () => open.delete(l)),
    request: async (method: string) => {
      if (!link.connected) throw new Error("not connected");
      if (method === "workspace.icon") {
        asked.push(method);
        return answers ? { dataUrl: PNG, host: null } : new Promise((_, refuse) => cut.add(refuse));
      }
      return method === "workspace.list" ? [{ ...ROW }] : method === "project.list" ? [] : { defaults: null };
    },
  };
  const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));
  return {
    asked,
    attach: () => act(() => workspaceStore.attach(link as unknown as Link)),
    opens: async () => { link.connected = true; for (const l of open) l(); await settle(); },
    /** As a socket does: what is out is refused, then the close is told. */
    drops: async () => { link.connected = false; for (const refuse of cut) refuse(new Error("closed")); cut.clear(); act(() => close.forEach((l) => l())); await settle(); },
    hold: (on: boolean) => { answers = !on; },
  };
}
const fromMirror = () => workspaceStore.hydrate([{ environmentId: "a", workspaces: [ROW], projects: [] }]);
const marks = {
  "Classic's row": () => <WorkspaceGlyph logoPath={null} mascotName={null} color="" projectKey="w1" workspaceId="w1" />,
  "One Docket's row": () => {
    const identity = workspaceIdentity({ workspaces: workspaceStore.workspaces, primary: "a", box: "a", ownOrder: [], workOn: new Set(), reachable: new Set(["a"]), links: [] });
    return <ProjectMark group={identity.tabs[0]!.code[0]!} />;
  },
};

afterEach(() => {
  cleanup();
  workspaceStore.reset();
  localStorage.clear();
});

for (const [name, mark] of Object.entries(marks))
  describe(`${name}, painted from the launch mirror`, () => {
    const image = (el: HTMLElement) => el.querySelector("img")?.getAttribute("src") ?? null;

    it("shows the repo's icon once the link is up, asked one time however often the link returns", async () => {
      const a = computer();
      fromMirror();
      const view = render(mark());
      expect(image(view.container)).toBeNull();
      await a.attach();
      await a.opens();
      expect(image(view.container)).toBe(PNG);
      for (let i = 0; i < 3; i++) {
        await a.drops();
        await a.opens();
      }
      expect(a.asked).toHaveLength(1);
    });

    it("does so too when it is drawn between the link's coming and its opening", async () => {
      const a = computer();
      fromMirror();
      await a.attach();
      const view = render(mark());
      await a.opens();
      expect(image(view.container)).toBe(PNG);
      expect(a.asked).toHaveLength(1);
    });

    it("asks again for an icon whose ask the link's fall cut off", async () => {
      const a = computer();
      fromMirror();
      const view = render(mark());
      await a.attach();
      a.hold(true);
      await a.opens();
      expect(a.asked).toHaveLength(1);
      await a.drops();
      a.hold(false);
      await a.opens();
      expect(image(view.container)).toBe(PNG);
      expect(a.asked).toHaveLength(2);
    });
  });
